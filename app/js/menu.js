// The TV menu and phone remote share the same flat settings model. Grouping is
// presentation only; stable names keep focus when an effect adds/removes rows.
export const SECTIONS = ["Visuals", "Now playing", "Listening", "System"];
export function groupRows(rows) {
  return SECTIONS.map(name => ({name, rows:rows.filter(r => (SECTIONS.includes(r.group) ? r.group : "Visuals") === name)}))
    .filter(group => group.rows.length);
}
export function menuNavigation() {
  let section = SECTIONS[0], selected = "", inside = false;
  function state(rows) {
    const groups=groupRows(rows);
    const group=groups.find(g=>g.name===section)||groups[0];
    if (!group) return {groups,group:null,row:null,inside};
    section=group.name;
    const row=group.rows.find(r=>r.name===selected)||group.rows[0];
    selected=row.name;
    return {groups,group,row,inside};
  }
  return {
    state,
    reset(){inside=false;},
    select(name){if(section!==name)selected=""; section=name; inside=false;},
    focus(name){selected=name;inside=true;},
    key(key, rows) {
      const {groups,group,row}=state(rows);
      if(!group)return "close";
      if(key==="menu") return "close";
      if(key==="back") {if(!inside)return "close"; inside=false;return;}
      if(key==="up"||key==="down") {
        const list=inside?group.rows:groups;
        const next=list[(list.indexOf(inside?row:group)+(key==="down"?1:-1)+list.length)%list.length];
        if(inside)selected=next.name; else {section=next.name;selected="";}
      } else if(["left","right","ok"].includes(key)) {
        if(!inside){inside=true;return;}
        // Only OK activates actions; arrow keys change values.
        if(key==="ok"||row.value!=null) return {row,by:key==="left"?-1:1};
      }
    },
  };
}
const node=(tag,cls,text)=>{
  const n=document.createElement(tag); if(cls)n.className=cls;
  if(text!=null)n.textContent=text; return n;
};
export function menu(root, rows, {caption=()=>"",onerror=()=>{}}={}) {
  let timer, previous="", selected;
  const nav=menuNavigation();
  root.setAttribute("role","dialog");
  root.setAttribute("aria-label","Fidelity settings");
  function operate(row,by) {
    try {
      const result=row.change(by);
      if(result?.then) result.then(()=>m.draw(),onerror);
    }
    catch(e){onerror(e);}
  }
  function kind(r) {
    if(r.value==null)return "action";
    return typeof r.on==="boolean" && ["On","Off","Yes","No"].includes(r.value) ? "toggle" : "step";
  }
  function draw() {
    const list=rows(), {groups,group,row,inside}=nav.state(list);
    if(!group) return;
    const subtitle=caption();
    // Only structural changes rebuild the panel. Hidden sections need no updates.
    const key=JSON.stringify([group.name,inside,groups.map(g=>g.name),group.rows.map(r=>[r.name,kind(r)])]);
    if(key===previous) {
      const caption=root.querySelector(".menu-caption");
      if(caption.textContent!==subtitle)caption.textContent=subtitle;
      const entries=root.querySelector(".menu-entries");
      group.rows.forEach((r,i)=>{
        const item=entries.children[i];
        item.setting=r; // Keep click handlers current even when the label is unchanged.
        if(r.value==null)return;
        const value=item.querySelector(".value");
        if(value.textContent!==String(r.value)) {
          value.textContent=r.value;
          item.setAttribute("aria-label",r.name+": "+r.value);
        }
        if(kind(r)==="toggle")item.lastElementChild.classList.toggle("enabled",r.on);
      });
      if(inside && selected!==row?.name) {
        selected=row?.name;
        entries.querySelector(".here")?.classList.remove("here");
        entries.children[group.rows.findIndex(r=>r.name===selected)]?.classList.add("here");
        reveal(entries);
      }
      return;
    }
    selected=row?.name;
    previous=key;
    const head=node("header","menu-header"), label=node("div","menu-title","Settings");
    head.append(label,node("div","menu-caption",subtitle));
    const body=node("div","menu-body"), rail=node("nav","menu-rail"), panel=node("section","menu-panel");
    rail.setAttribute("aria-label","Settings sections");
    for(const g of groups) {
      const active=g===group, button=node("button","menu-tab"+(active?" active":"")+(!inside&&active?" here":""),g.name);
      button.type="button"; button.setAttribute("aria-current",active?"true":"false");
      button.onclick=()=>{m.touch();nav.select(g.name);draw();};
      rail.append(button);
    }
    panel.setAttribute("aria-label",group.name);
    const entries=node("div","menu-entries");
    for(const r of group.rows) {
      const active=inside&&r.name===row?.name, item=node("button","row"+(active?" here":""));
      item.type="button";item.setAttribute("aria-label",r.value!=null?r.name+": "+r.value:r.name);
      item.append(node("span","menu-name",r.name));
      if(kind(r)==="toggle") {
        const toggle=node("span","menu-toggle"+(r.on?" enabled":""));
        toggle.append(node("span","menu-dot")); item.append(node("span","value toggle-value",r.value),toggle);
      } else if(r.value!=null) {
        item.append(node("span","menu-chevron","‹"),node("span","value",r.value),node("span","menu-chevron","›"));
      } else item.append(node("span","menu-chevron","›"));
      item.setting=r;
      item.onclick=event=>{m.touch();nav.focus(r.name);operate(item.setting,event.target===item.children[1] && event.target.textContent==="‹"?-1:1);if(m.open)draw();};
      entries.append(item);
    }
    panel.append(entries);body.append(rail,panel);
    const footer=node("footer","menu-footer");
    footer.append(node("span","",inside?"↑ ↓  Select    ← →  Change    OK  Confirm":"↑ ↓  Section    OK  Open"),
      node("span","",inside?"Back  Sections":"Back  Close"));
    root.replaceChildren(head,body,footer);
    reveal(entries);
  }
  function reveal(entries) {
    const active=entries.querySelector(".here");
    if(active && (active.offsetTop<entries.scrollTop||active.offsetTop+active.offsetHeight>entries.scrollTop+entries.clientHeight))
      entries.scrollTop=Math.max(0,active.offsetTop-entries.clientHeight/2);
  }
  const m={
    rows,
    get open(){return !root.hidden;},
    show(){root.hidden=false;nav.reset();previous="";m.touch();draw();},
    hide(){root.hidden=true;clearTimeout(timer);previous="";},
    draw:()=>!root.hidden&&draw(),
    touch(){clearTimeout(timer);timer=setTimeout(m.hide,30000);},
    key(k){
      m.touch();const action=nav.key(k,rows());
      if(action==="close")return m.hide();
      if(action?.row)operate(action.row,action.by);
      if(m.open)draw();
    },
  };
  return m;
}
