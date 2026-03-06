import Sidebar from "@/Layout/Sidebar/Sidebar";
import Content from "@/Layout/Content/Content";
import { useState } from "react";

export default function Layout() {
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const handleMouseEnter = () => {
      setSidebarOpen(true);
    };

    const handleMouseLeave = () => {
      setSidebarOpen(false);
    };
    return (
      <div className="relative flex flex-row w-full h-full py-2 px-2 gap-2">
        <div
          className={`absolute left-2 top-2 bottom-2 p-2 bg-white/20 backdrop-blur-md inset-shadow-20 shadow-md rounded-xl ${sidebarOpen ? "w-48" : "w-12"} transition-all duration-300 overflow-hidden z-10`}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
        >
          <Sidebar sidebarOpen={sidebarOpen} />
        </div>
        <main className="flex-1 h-full bg-gray-50 p-4 rounded-xl shadow-md ml-15">
          <Content />
        </main>
      </div>
    );
}