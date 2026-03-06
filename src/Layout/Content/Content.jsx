import { Outlet } from 'react-router-dom';

export default function Content() {
  return (
    <div className="w-full h-full p-4 overflow-auto">
      <Outlet />
    </div>
  );
}