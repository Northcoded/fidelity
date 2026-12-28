// Records come from the covers folder: "Artist - Album (Year).jpg". The server reads the names.
import { fromImage, HOUSE } from "./palette.js";

export async function loadRecords() {
  try {
    return await (await fetch("/api/records")).json();
  } catch {
    return [];
  }
}

// Fetch the picture and work out its colours once.
export function prepare(record) {
  if (!record) return Promise.resolve(null);
  return (record.ready ??= new Promise((resolve) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = async () => {
      try { await image.decode(); } catch { /* Already loaded, allow drawing. */ }
      record.image = image;
      record.palette = fromImage(image);
      resolve(record);
    };
    image.onerror = () => {
      record.palette = HOUSE;
      resolve(record);
    };
    image.src = record.cover;
  }));
}
