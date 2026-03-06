import { useState } from "react";
import { useNavigate } from "react-router";
import { DynamicIcon } from "lucide-react/dynamic";
import PAGES from "@/ListPages.json";

export default function Sidebar({ sidebarOpen }) {
    return (
        <div 
            className={`h-full flex flex-col overflow-hidden`}
        >
            <div className="flex-1 flex flex-col gap-2 overflow-y-auto scrollbar-hide">
                {Object.keys(PAGES).map((key) => (
                    <SidebarItem key={key} page={PAGES[key]} sidebarOpen={sidebarOpen} />
                ))}
            </div>
        </div>
    );
}

const SidebarItem = ({ page, sidebarOpen }) => {
    const [expanded, setExpanded] = useState(false);
    const navigate = useNavigate();
    const hasSubPages = page.subPages && Object.keys(page.subPages).length > 0;

    const handleNavigate = (path) => {
        navigate(path);
    };

    return (
      <div>
        <div
          className={`flex items-center justify-between gap-2 px-2 rounded-lg bg-white/5 hover:bg-white/15 hover:shadow-inner shadow-sm transition-all duration-200 whitespace-nowrap`}
        >
          <div 
            className="flex items-center gap-2 flex-1 cursor-pointer py-2"
            onClick={() => handleNavigate(page.path)}
          >
            <span className={`icon-${page.icon} text-xl flex-shrink-0`}>
                <DynamicIcon name={page.icon} color="blue" size={15} />
            </span>
            {sidebarOpen && <span className="text-sm">{page.name}</span>}
          </div>
          {hasSubPages && sidebarOpen && (
            <button
              className={`flex-shrink-0 p-1.5 rounded-md transition-all duration-200 ${
                expanded 
                  ? "bg-white/15 shadow-inner" 
                  : "bg-white/5 hover:bg-white/15 hover:shadow-inner shadow-sm"
              }`}
              onClick={(e) => {
                e.stopPropagation();
                setExpanded(!expanded);
              }}
            >
              <DynamicIcon 
                name="arrow-down-from-line" 
                color="blue" 
                size={15}
                className={`transition-transform duration-200 ${expanded ? "rotate-180" : ""}`}
              />
            </button>
          )}
        </div>
        {hasSubPages && expanded && sidebarOpen && (
          <div className="pl-4 mt-2 flex flex-col gap-1">
            {Object.keys(page.subPages).map((subKey) => {
              const subPage = page.subPages[subKey];
              return (
                <div
                  key={subKey}
                  className="flex items-center gap-2 px-3 py-2 rounded-lg bg-white/3 hover:bg-white/10 hover:shadow-inner shadow-sm cursor-pointer transition-all duration-200 whitespace-nowrap"
                  onClick={() => handleNavigate(subPage.path)}
                >
                  <span
                    className={`icon-${subPage.icon} text-lg flex-shrink-0`}
                  >
                    <DynamicIcon name={subPage.icon} color="blue" size={13} />
                  </span>
                  <span className="text-xs">{subPage.name}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
}