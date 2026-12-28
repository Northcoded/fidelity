// Lyrics over whatever is on: big enough for the couch, the current line in the cover's colour.
const LINE = 124;

export function lyricsView(root) {
  root.innerHTML = '<div class="shade"></div><div class="window"><div class="roll"></div></div>';
  const roll = root.querySelector(".roll");
  let lines = [],
    at = -2;
  return {
    set(next) {
      lines = next;
      at = -2;
      roll.replaceChildren(
        ...lines.map((l) => Object.assign(document.createElement("div"), { textContent: l.text || "♪" })),
      );
      this.fit();
    },
    // Long lines get smaller rather than wrapping, so the scroll stays even.
    fit() {
      const was = root.hidden;
      root.hidden = false;
      const nodes = Array.from(roll.children);
      for (const node of nodes) node.style.fontSize = "";
      const widths = nodes.map(node => node.scrollWidth);
      widths.forEach((width, i) => {
        if (width > 1700) nodes[i].style.fontSize = Math.max(44, Math.floor(88 * 1700 / width)) + "px";
      });
      root.hidden = was;
    },
    get any() {
      return lines.length > 0;
    },
    // Returns the current line, for scenes that show it their own way.
    show(seconds, visible) {
      let now = -1, end = lines.length;
      while (seconds != null && end-now>1) {
        const mid = Math.floor((end+now)/2);
        if (lines[mid].at <= seconds+.25) now=mid;
        else end=mid;
      }
      if (now !== at) {
        roll.children[at]?.classList.remove("now");
        roll.children[now]?.classList.add("now");
        [...roll.children].forEach((l, i) => l.classList.toggle("past", i < now));
        roll.style.transform = `translateY(${-Math.max(0, now) * LINE}px)`;
        at = now;
      }
      root.classList.toggle("on", visible && lines.length > 0 && seconds != null && seconds < lines.at(-1).at + 12);
      return lines[now]?.text || "";
    },
  };
}
