// The menu a TV remote drives: up and down choose a row, left and right change it, OK does the obvious thing.
//   rows() gives [{ name, value, change(by), on }]; on is true or false for a switch
export function menu(root, rows) {
  let at = 0,
    timer;
  function draw() {
    const list = rows();
    at = Math.min(at, list.length - 1);
    root.replaceChildren(
      ...list.map((r, i) => {
        const row = document.createElement("div");
        row.className = i === at ? "row here" : "row";
        const name = Object.assign(document.createElement("span"), { textContent: r.name }),
          value = Object.assign(document.createElement("span"), { className: "value", textContent: r.value ?? "" });
        if (r.value != null) value.classList.add("changes");
        row.append(name, value);
        return row;
      }),
    );
    const active = root.children[at];
    if (active.offsetTop < root.scrollTop || active.offsetTop + active.offsetHeight > root.scrollTop + root.clientHeight)
      root.scrollTop = active.offsetTop - root.clientHeight / 2;
  }
  const m = {
    rows,
    get open() {
      return !root.hidden;
    },
    show() {
      root.hidden = false;
      m.touch();
      draw();
    },
    hide() {
      root.hidden = true;
      clearTimeout(timer);
    },
    draw: () => !root.hidden && draw(),
    touch() {
      clearTimeout(timer);
      timer = setTimeout(m.hide, 15000);
    },
    key(k) {
      const list = rows();
      m.touch();
      if (k === "up" || k === "down") at = (at + (k === "down" ? 1 : -1) + list.length) % list.length;
      else if (k === "back" || k === "menu") return m.hide();
      else list[at].change(k === "left" ? -1 : 1);
      if (m.open) draw();
    },
  };
  return m;
}
