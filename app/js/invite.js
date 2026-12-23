// The code a phone scans to become a remote.

function draw(qrcode, text) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const n = code.getModuleCount(),
    edge = 4; // the quiet border a camera needs
  let path = "";
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) if (code.isDark(y, x)) path += `M${x + edge} ${y + edge}h1v1h-1z`;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"),
    dots = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", `0 0 ${n + edge * 2} ${n + edge * 2}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  dots.setAttribute("d", path);
  dots.setAttribute("fill", "#141411");
  svg.append(dots);
  return svg;
}

export function invite(root) {
  let timer;
  const line = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
  const me = {
    get open() {
      return !root.hidden;
    },
    hide() {
      root.hidden = true;
      root.replaceChildren(); // the code is a key, so it doesn't stay on the page
      clearTimeout(timer);
    },
    async show() {
      let parts;
      try {
        const { url, problem } = await (await fetch("/api/phones")).json();
        parts = problem
          ? [line("b", "Phone remote"), line("span", problem)]
          : [
              line("b", "Scan with your phone"),
              draw((await import("/vendor/qrcode.mjs")).default, url),
              line("span", `On the same Wi-Fi as this TV (${new URL(url).host}).`),
            ];
      } catch (e) {
        parts = [line("b", "Phone remote"), line("span", e.message)];
      }
      root.replaceChildren(...parts);
      root.hidden = false;
      clearTimeout(timer);
      timer = setTimeout(me.hide, 120000);
    },
  };
  return me;
}
