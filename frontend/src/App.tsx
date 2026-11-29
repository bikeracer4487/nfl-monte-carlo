import { HashRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Layout } from './components/Layout';
import { Standings } from './pages/Standings';
import { Schedule } from './pages/Schedule';
import { Simulation } from './pages/Simulation';
import { Paths } from './pages/Paths';
import { SimulationProvider } from './context/SimulationContext';

const queryClient = new QueryClient();

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SimulationProvider>
        <HashRouter>
          <Routes>
            <Route path="/" element={<Layout />}>
              <Route index element={<Standings />} />
              <Route path="schedule" element={<Schedule />} />
              <Route path="simulation" element={<Simulation />} />
              <Route path="paths" element={<Paths />} />
            </Route>
          </Routes>
        </HashRouter>
      </SimulationProvider>
    </QueryClientProvider>
  );
}

export default App;
