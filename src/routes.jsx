import { Routes, Route } from 'react-router-dom';
import Layout from './Layout/Layout';
import Home from './Pages/Home';
import Mantenimiento from './Pages/Mantenimiento/Mantenimiento';
import ResumenDiario from './Pages/Mantenimiento/ResumenDiario';
import Maquinas from './Pages/Mantenimiento/Maquinas';
import PAGES from './ListPages.json';

// Generar rutas dinámicamente basadas en ListPages.json
function generateRoutes() {
  const routes = [];

  Object.keys(PAGES).forEach((key) => {
    const page = PAGES[key];

    // Importar componente dinámicamente basado en el nombre de la página
    let Component = null;
    if (key === 'home') {
      Component = Home;
    } else if (key === 'mantenimiento') {
      Component = Mantenimiento;
    }

    if (Component) {
      routes.push(
        <Route key={key} path={page.path} element={<Component />} />
      );
    }

    // Rutas para subpáginas
    if (page.subPages && Object.keys(page.subPages).length > 0) {
      Object.keys(page.subPages).forEach((subKey) => {
        const subPage = page.subPages[subKey];
        let SubComponent = null;

        if (subKey === 'Resumen_diario') {
          SubComponent = ResumenDiario;
        } else if (subKey === 'Maquinas') {
          SubComponent = Maquinas;
        }

        if (SubComponent) {
          routes.push(
            <Route key={`${key}-${subKey}`} path={subPage.path} element={<SubComponent />} />
          );
        }
      });
    }
  });

  return routes;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Layout />}>
        {generateRoutes()}
      </Route>
    </Routes>
  );
}
