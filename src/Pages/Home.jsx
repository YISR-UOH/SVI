import { useState, useEffect } from 'react';
import ListPages from '@/ListPages.json';
import { FolderInput, FileInput, ChevronDown } from "lucide-react";
import { loadFiles, loadFromHandle, storeHandle, getHandle, getFolderFiles } from '@/utils/readFiles';

export default function Home() {
  const getExpectedFolders = () => {
    const folders = [];
    Object.entries(ListPages).forEach(([key, page]) => {
      if (key !== 'home') {
        folders.push({ key, name: page.name, path: page.path });
      }
    });
    return folders;
  };

  const [folderData, setFolderData] = useState(() => {
    const data = {};
    getExpectedFolders().forEach(folder => {
      const stored = localStorage.getItem(`folder_${folder.key}`);
      if (stored) {
        try {
          data[folder.key] = JSON.parse(stored);
          if (!data[folder.key].files) data[folder.key].files = [];
        } catch {
          data[folder.key] = { name: stored, count: 0, percent: 0, files: [] };
        }
      }
    });
    return data;
  });

  useEffect(() => {
    const loadStoredFolders = async () => {
      for (const folder of getExpectedFolders()) {
        const handle = await getHandle(folder.key);
        if (handle) {
          try {
            await loadFromHandle(handle, folder.key);
            const files = await getFolderFiles(folder.key);
            const fileNames = files.map(f => f.fileName);
            const fileCount = fileNames.length;
            setFolderData(prev => ({
              ...prev,
              [folder.key]: { name: handle.name, count: fileCount, percent: 100, files: fileNames }
            }));
          } catch (error) {
            console.error('Error loading stored folder:', error);
          }
        }
      }
    };
    loadStoredFolders();
  }, []);

  const handleSelectFolder = async (folderKey) => {
    try {
      const handle = await window.showDirectoryPicker();
      await storeHandle(folderKey, handle);

      const files = [];
      for await (const [name, entry] of handle.entries()) {
        if (entry.kind === 'file' && name.endsWith('.xlsb') && !name.includes('.DS_Store') && !name.startsWith('~') && !name.endsWith('.tmp')) {
          const file = await entry.getFile();
          files.push(file);
        }
      }

      const fileNames = files.map(f => f.name);
      const fileCount = fileNames.length;
      const loadPercent = 0; // Start at 0
      const folderName = handle.name;

      setFolderData(prev => ({
        ...prev,
        [folderKey]: { name: folderName, count: fileCount, percent: loadPercent, files: fileNames }
      }));
      localStorage.setItem(`folder_${folderKey}`, JSON.stringify({ name: folderName, count: fileCount, percent: loadPercent, files: fileNames }));

      await loadFiles(files, folderKey, (percent, key) => {
        if (key === folderKey) {
          setFolderData(prev => ({
            ...prev,
            [key]: { ...prev[key], percent: Math.round(percent) }
          }));
        }
      });

      const indexedFiles = await getFolderFiles(folderKey);
      setFolderData((prev) => ({
        ...prev,
        [folderKey]: {
          ...prev[folderKey],
          percent: 100,
          files: indexedFiles.map((item) => item.fileName),
          count: indexedFiles.length,
        },
      }));
    } catch (error) {
      console.error('Error selecting folder:', error);
    }
  };

  return (
    <div className="w-full h-full flex flex-col gap-4 p-6">
      <div className="bg-white rounded-lg shadow-md p-6">
        <h1 className="text-3xl font-bold text-gray-800 mb-4">
          Sistema de Visualización Integrado
        </h1>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-blue-50 p-4 rounded-lg border border-blue-200">
            <h3 className="text-lg font-semibold text-blue-900 mb-2">
              📊 Mantenimiento
            </h3>
            <p className="text-blue-700">
              Accede a los resúmenes diarios y reportes de mantenimiento
            </p>
          </div>
          <div className="bg-green-50 p-4 rounded-lg border border-green-200">
            <h3 className="text-lg font-semibold text-green-900 mb-2">
              ✨ Características
            </h3>
            <p className="text-green-700">
              Sistema robusto y escalable para la gestión integral
            </p>
          </div>
        </div>
      </div>
      <div className="bg-white rounded-lg shadow-md p-6">
        <h2 className="text-2xl font-bold text-gray-800 mb-4">
          Configuración de Carpetas de Datos
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {getExpectedFolders().map((folder) => {
            const data = folderData[folder.key];
            return (
              <div
                key={folder.key}
                className={`p-4 rounded-lg border backdrop-blur-md transition-all duration-300 ${
                  data?.count > 0
                    ? "bg-white/30 border-white/40 shadow-[inset_4px_4px_8px_rgba(0,0,0,0.1),inset_-4px_-4px_8px_rgba(255,255,255,0.8)]"
                    : "bg-white/20 border-white/30 shadow-[4px_4px_8px_rgba(0,0,0,0.1),-4px_-4px_8px_rgba(255,255,255,0.8)]"
                }`}
              >
                <h3 className="text-lg font-semibold mb-2 flex items-center">
                  <FolderInput className="mr-2 w-5 h-5" /> {folder.name} (
                  {folder.path})
                </h3>
                <p className="mb-2 text-sm flex items-center">
                  <FileInput className="mr-2 w-4 h-4" /> Archivos:{" "}
                  {data?.count || 0}
                </p>
                <div className="mb-4">
                  <p className="text-sm mb-1">Progreso de carga</p>
                  <div className="w-full bg-white/20 rounded-full h-2">
                    <div
                      className="bg-blue-400 h-2 rounded-full transition-all duration-300"
                      style={{ width: `${data?.percent || 0}%` }}
                    ></div>
                  </div>
                </div>
                <button
                  className="cursor-pointer bg-blue-500 text-white px-4 py-2 rounded"
                  onClick={() => handleSelectFolder(folder.key)}
                >
                  Seleccionar Carpeta
                </button>
                {data?.name && (
                  <p className="mt-2 text-sm text-gray-600">
                    Seleccionada: {data.name}
                  </p>
                )}
                {data?.files && data.files.length > 0 && (
                  <details className="mt-4">
                    <summary className="cursor-pointer text-sm font-medium flex items-center">
                      <ChevronDown className="mr-2 w-4 h-4" /> Archivos cargados
                      ({data.files.length})
                    </summary>
                    <ul className="mt-2 text-xs list-disc list-inside max-h-32 overflow-y-auto">
                      {data.files.map((file, idx) => (
                        <li key={idx}>{file}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
