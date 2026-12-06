import sys
from pathlib import Path
import logging
from typing import List, Optional, Dict, Any
from contextlib import asynccontextmanager
from pydantic import BaseModel

# Add backend directory to path so we can import src
backend_dir = Path(__file__).resolve().parent.parent
sys.path.append(str(backend_dir))

from fastapi import FastAPI, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from src.utils.logger import setup_logger
from src.utils.config import Config
from src.data.cache_manager import CacheManager
from src.data.espn_api import ESPNAPIClient
from src.data.models import CURRENT_SEASON, Team, Game
from src.simulation.monte_carlo import simulate_season, SimulationResult
from src.simulation.standings import calculate_standings
from simulation_jobs import SimulationJobManager

# Setup logging
logger = setup_logger(__name__)

# Global state
class AppState:
    def __init__(self):
        self.config = Config.load()
        self.cache_manager = CacheManager(self.config.CACHE_DIRECTORY)
        self.espn_client = ESPNAPIClient(
            base_url=self.config.ESPN_API_BASE_URL,
            core_api_url=self.config.ESPN_API_BASE_URL # Assuming same base for now
        )
        self.teams: List[Team] = []
        self.games: List[Game] = []
        self.simulation_result: Optional[SimulationResult] = None
        self.job_manager = SimulationJobManager()

state = AppState()

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Load data on startup."""
    logger.info("Loading data...")
    
    # Load teams
    state.teams = state.cache_manager.load_teams()
    if not state.teams:
        try:
            state.teams = state.espn_client.fetch_teams()
            state.cache_manager.save_teams(state.teams)
        except Exception as e:
            logger.error(f"Failed to load teams: {e}")
            state.teams = []

    # Load schedule, with the user's saved what-if results applied
    state.games = state.cache_manager.load_schedule_with_overrides()
    if not state.games:
        try:
            state.games = state.espn_client.fetch_schedule()
            state.cache_manager.save_schedule(state.games)
            state.games = state.cache_manager.load_schedule_with_overrides() or []
        except Exception as e:
            logger.error(f"Failed to load schedule: {e}")
            state.games = []

    logger.info(f"Loaded {len(state.teams)} teams and {len(state.games)} games")
    yield
    # Clean up resources if needed

app = FastAPI(title="NFL Monte Carlo API", lifespan=lifespan)

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/status")
async def health_check():
    """Health check endpoint."""
    return {
        "status": "ok", 
        "message": "NFL Monte Carlo Backend is running",
        "teams_loaded": len(state.teams),
        "games_loaded": len(state.games)
    }

@app.get("/standings")
async def get_standings():
    """Get current standings based on actual results."""
    if not state.teams or not state.games:
        raise HTTPException(status_code=503, detail="Data not loaded")
    
    standings = calculate_standings(state.games, state.teams)
    
    # Convert to list for JSON response
    standings_list = []
    for team_id, standing in standings.items():
        team = next((t for t in state.teams if t.id == team_id), None)
        standings_list.append({
            "team_id": team_id,
            "team_name": team.name if team else "Unknown",
            "wins": standing.wins,
            "losses": standing.losses,
            "ties": standing.ties,
            "win_percentage": standing.win_percentage,
            "division_wins": standing.division_wins,
            "division_losses": standing.division_losses,
            "division_ties": standing.division_ties,
            "conference_wins": standing.conference_wins,
            "conference_losses": standing.conference_losses,
            "conference_ties": standing.conference_ties,
            "points_for": standing.points_for,
            "points_against": standing.points_against,
            "net_points": standing.net_points,
        })
        
    return standings_list

@app.get("/teams")
async def get_teams():
    """Get all teams."""
    if not state.teams:
        raise HTTPException(status_code=503, detail="Data not loaded")
    return [state.cache_manager._serialize_team(t) for t in state.teams]

@app.get("/schedule")
async def get_schedule(week: Optional[int] = None):
    """Get schedule, optionally filtered by week."""
    if not state.games:
        raise HTTPException(status_code=503, detail="Data not loaded")
        
    games = state.games
    if week is not None:
        games = [g for g in games if g.week == week]
        
    # Serialize games
    return [state.cache_manager._serialize_game(g) for g in games]

@app.get("/schedule/status")
async def get_schedule_status():
    """Get schedule status including overrides and last update time."""
    overrides = state.cache_manager.load_overrides()
    last_updated = state.cache_manager.get_last_schedule_update()
    
    return {
        "has_overrides": bool(overrides),
        "last_updated": last_updated.isoformat() if last_updated else None,
        "season": state.games[0].season if state.games else CURRENT_SEASON,
    }

@app.post("/schedule/reload")
async def reload_schedule():
    """Re-read the schedule cache from disk, after a script has updated it."""
    games = state.cache_manager.load_schedule_with_overrides()
    if not games:
        raise HTTPException(status_code=500, detail="No cached schedule to reload")

    state.games = games
    return {
        "status": "success",
        "games_loaded": len(games),
        "games_final": sum(1 for g in games if g.is_completed),
    }

class SimulateRequest(BaseModel):
    num_simulations: int = 10000
    random_seed: Optional[int] = None

@app.post("/simulate")
async def run_simulation(request: SimulateRequest, background_tasks: BackgroundTasks):
    """Run Monte Carlo simulation."""
    if not state.teams or not state.games:
        raise HTTPException(status_code=503, detail="Data not loaded")

    # Run simulation synchronously for now (it's fast enough for <10k)
    # For larger sims, we might want to offload to a thread/process
    try:
        result = simulate_season(
            games=state.games,
            teams=state.teams,
            num_simulations=request.num_simulations,
            random_seed=request.random_seed,
        )
        state.simulation_result = result
        
        # Serialize result
        response = {
            "num_simulations": result.num_simulations,
            "execution_time": result.execution_time_seconds,
            "team_stats": {}
        }
        
        for team_id, stats in result.team_stats.items():
            response["team_stats"][team_id] = {
                "playoff_probability": stats.playoff_probability,
                "division_win_probability": stats.division_win_probability,
                "first_seed_probability": stats.first_seed_probability,
                "average_wins": stats.average_wins,
                "seed_probabilities": stats.seed_probabilities
            }
            
        return response
        
    except Exception as e:
        logger.error(f"Simulation failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))

class OverrideRequest(BaseModel):
    game_id: str
    home_score: Optional[int] = None
    away_score: Optional[int] = None
    is_overridden: bool = True


class SimulationJobRequest(BaseModel):
    num_simulations: int = 10000
    random_seed: Optional[int] = None


@app.post("/simulation-jobs")
async def create_simulation_job(request: SimulationJobRequest):
    """Start an asynchronous simulation job."""
    if not state.teams or not state.games:
        raise HTTPException(status_code=503, detail="Data not loaded")

    try:
        job = state.job_manager.start_job(
            games=state.games,
            teams=state.teams,
            num_simulations=request.num_simulations,
            random_seed=request.random_seed,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc))

    return job.to_dict()


@app.get("/simulation-jobs/{job_id}")
async def get_simulation_job(job_id: str):
    """Fetch status/progress for a simulation job."""
    job = state.job_manager.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    return job.to_dict()


@app.delete("/simulation-jobs/{job_id}")
async def cancel_simulation_job(job_id: str):
    """Cancel a running simulation job."""
    job = state.job_manager.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    state.job_manager.cancel_job(job_id)
    return job.to_dict()

@app.post("/override")
async def set_override(request: OverrideRequest):
    """Set override for a game."""
    game = next((g for g in state.games if g.id == request.game_id), None)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")
        
    game.is_overridden = request.is_overridden
    if request.is_overridden:
        game.override_home_score = request.home_score
        game.override_away_score = request.away_score
    
    # Save overrides to cache
    overrides = state.cache_manager.load_overrides()
    if request.is_overridden:
        overrides[request.game_id] = {
            "home_score": request.home_score,
            "away_score": request.away_score,
        }
    else:
        overrides.pop(request.game_id, None)
        
    state.cache_manager.save_overrides(overrides)
    
    return {"status": "success", "game": state.cache_manager._serialize_game(game)}

@app.post("/overrides/reset")
async def reset_overrides():
    """Reset all user overrides."""
    state.cache_manager.clear_overrides()
    
    # Reload schedule to clear overrides in memory
    state.games = state.cache_manager.load_schedule()
    if not state.games:
         # Fallback if cache is missing
         try:
            state.games = state.espn_client.fetch_schedule()
            state.cache_manager.save_schedule(state.games)
         except Exception as e:
            logger.error(f"Failed to reload schedule after reset: {e}")
            raise HTTPException(status_code=500, detail="Failed to reload schedule")

    return {"status": "success", "message": "All overrides reset"}

if __name__ == "__main__":
    import uvicorn
    import os
    port = int(os.getenv("PORT", 8000))
    uvicorn.run(app, host="127.0.0.1", port=port)
