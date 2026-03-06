import { Routes, Route } from 'react-router-dom';
import Layout from "@/Layout/Layout"
import Home from "@/Pages/Home";
import Mantenimiento from "@/Pages/Mantenimiento/Mantenimiento";
import ResumenDiario from "@/Pages/Mantenimiento/ResumenDiario";
import Maquinas from "@/Pages/Mantenimiento/Maquinas";

function App() {
  return (
    <div className="h-screen bg-sky-900 scrollbar-hide flex items-center justify-center">
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="home" element={<Home />} />
          <Route path="mantenimiento" element={<Mantenimiento />} />
          <Route path="mantenimiento/resumen-diario" element={<ResumenDiario />} />
          <Route path="mantenimiento/maquinas" element={<Maquinas />} />
        </Route>
      </Routes>
    </div>
  );
}

export default App
