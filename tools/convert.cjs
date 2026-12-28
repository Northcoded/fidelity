// Offline only. The converter emits executable equations. Review before installing.
global.window = global;
const {convertPreset} = require("milkdrop-preset-converter");
delete global.window;
global.document = {};
const lines = require("node:readline").createInterface({input:process.stdin});
console.log = console.warn = console.error;
(async () => {
  const rows = [];
  for await (const line of lines) {
    const [name, source] = JSON.parse(line);
    try {
      const preset = await convertPreset(source);
      delete preset.presetParts;
      rows.push([require("node:path").parse(name).name, preset]);
    } catch (error) {
      console.error(name, error.message);
      process.exitCode = 1;
    }
  }
  process.stdout.write(JSON.stringify(rows));
})();
