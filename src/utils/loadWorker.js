import * as XLSX from 'xlsx';

self.onmessage = async function(e) {
  const { files, folderKey } = e.data;
  const results = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    try {
      const arrayBuffer = await file.arrayBuffer();
      const workbook = XLSX.read(arrayBuffer, { type: 'array' });
      results.push({
        key: `${folderKey}_${file.name}`,
        data: {
          workbook,
          fileName: file.name,
          loadedAt: new Date().toISOString(),
          sheets: workbook.SheetNames
        }
      });
      self.postMessage({
        type: 'progress',
        completed: i + 1,
        total: files.length,
        folderKey
      });
    } catch (error) {
      console.error(`Error reading file ${file.name}:`, error);
    }
  }

  self.postMessage(results);
};