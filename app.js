"use strict";
const SELECTED_DECK_KEY = "japanese-flashcards:selected-deck", NEW_LIMIT_KEY = "japanese-flashcards:new-limit";
const $ = id => document.getElementById(id);
const gradeButtons = [...document.querySelectorAll(".grade")];
let db, decks = [], progressByDeck = new Map(), deck = null, currentCardId = null;
let studyQueue = [], queueSnapshot = null, showing = false, dueTimer = null, busy = false, renderToken = 0;
let mode="review",sample=false,last=null;
const free=()=>sample||mode!=="review";
let imageUrls = [];
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("japanese-flashcards:changes") : null;
function preference(key, value) {
  try { if (value === undefined) return localStorage.getItem(key); if (value === null) localStorage.removeItem(key); else localStorage.setItem(key,value); } catch (_) { /* Preferences are optional; study data is in IndexedDB. */ }
}
function setStatus(message) { $("status").textContent = message; }
function record() { return progressByDeck.get(deck?.id); }
function fsrsFor(card) { return record().cards[card.id]; }
function currentCard() { return deck?.cards.find(c => c.id === currentCardId); }
function selectedNewLimit() { return StudyPolicy.validNewLimit($("newLimitSelect").value); }
function nextDueAt(now = Date.now()) {
  return deck?.cards.map(fsrsFor).filter(s => s.state !== FSRS.State.New).map(s => new Date(s.due).getTime()).filter(t => Number.isFinite(t) && t > now).sort((a,b)=>a-b)[0] || null;
}
function scheduleNextDueCheck() {
  clearTimeout(dueTimer);
  if (!deck) return;
  const tomorrow = new Date(); tomorrow.setHours(24,0,0,0);
  const due = Math.min(nextDueAt() || Infinity, tomorrow.getTime());
  dueTimer = setTimeout(() => { if (!busy) rebuildQueue(); else scheduleNextDueCheck(); }, Math.min(Math.max(50,due-Date.now()),2147483647));
}
function rebuildQueue() {
  clearTimeout(dueTimer);
  if (!deck) { studyQueue=[]; queueSnapshot=null; currentCardId=null; showing=false; render(); return; }
  if(free()){
    const pool=mode==="hard"?Journal.report(deck,record()).hard:mode==="reading"?deck.cards.filter(Journal.reading):deck.cards;
    studyQueue=pool.map(c=>c.id);
    for(let i=studyQueue.length-1;i>0;i--){
      const j=Math.floor(Math.random()*(i+1));
      [studyQueue[i],studyQueue[j]]=[studyQueue[j],studyQueue[i]];
    }
    studyQueue=studyQueue.slice(0,10);
    currentCardId=studyQueue[0]; showing=false;
    render();return;
  }
  queueSnapshot = StudyPolicy.queueForCollection({cards:deck.cards,stateFor:fsrsFor,states:FSRS.State,newLimit:selectedNewLimit(),introduction:record().dailyIntroduction,now:new Date()});
  studyQueue=queueSnapshot.queue;
  if (!studyQueue.includes(currentCardId)) { currentCardId=studyQueue[0]||null; showing=false; }
  render(); scheduleNextDueCheck();
}
function nextReviewText() { const due=nextDueAt(); return due ? `Next review ${new Date(due).toLocaleString()}` : "No reviews are scheduled"; }
function emptyText() {
  if (!queueSnapshot.remainingUnintroduced) return `All cards introduced · ${nextReviewText()}`;
  if (!queueSnapshot.remainingAllowance) return `Today's new-card limit is complete · ${nextReviewText()}`;
  return nextReviewText();
}
function queueSummary() {
  if(queueSnapshot.backlogPaused) return `${queueSnapshot.dueCount} due reviews · New cards paused until you catch up`;
  return `${queueSnapshot.dueCount} due · ${queueSnapshot.availableNew} new available`;
}
function updateButtons() {
  for(const id of ["mode","undo","shuffle","exit","restore","demo","start","stats"]) $(id).disabled=busy;
  $("save").disabled=busy||!decks.length;
  gradeButtons.forEach(b=>b.disabled=busy||!showing||!currentCard());
  for(const id of ["previousButton","nextButton"]) $(id).disabled=busy||!studyQueue.length;
  $("deckSelect").disabled=busy||!decks.length;
  $("newLimitSelect").disabled=busy;
  $("importButton").disabled=busy||!db;
  document.querySelectorAll(".delete-deck").forEach(b=>b.disabled=busy);
}
function releaseImages() { for(const url of imageUrls) URL.revokeObjectURL(url); imageUrls=[]; }
async function renderContent(container, side, token) {
  container.replaceChildren();
  if(side.text) { const el=document.createElement("div"); el.className=`content-text ${showing?"answer":"front-text"}`; el.textContent=side.text; container.append(el); }
  if(side.example) { const el=document.createElement("div"); el.className=showing?"example-ja":"example-en"; el.textContent=side.example; container.append(el); }
  if(side.image) {
    try {
      const blob=await DeckStorage.image(db,deck.id,side.image);
      if(token!==renderToken) return;
      if(!blob) throw new Error("A stored image is missing. Reimport the deck ZIP to restore it.");
      const image=document.createElement("img"), url=URL.createObjectURL(blob);
      imageUrls.push(url); image.src=url; image.alt=side.text||"Card illustration";
      container.prepend(image);
    } catch(error) { if(token===renderToken) setStatus(error.message); }
  }
}
function render() {
  const current=currentCard(), token=++renderToken;
  releaseImages();
  $("progress").hidden=!studyQueue.length;
  $("emptyState").hidden=Boolean(current);
  $("card").hidden=!current;
  $("revealNote").hidden=!current||showing;
  document.querySelector(".toolbar").hidden=!deck;
  $("welcome").hidden=!!deck;
  $("deckSelect").parentElement.hidden=sample;
  $("newLimitSelect").parentElement.hidden=free();
  $("mode").options[3].disabled=sample;
  $("mode").options[0].textContent=sample?"Sample":"Daily review";
  $("exit").hidden=!sample;
  $("shuffle").hidden=!free()||!current;
  $("undo").hidden=!last||free()||last.previous.deckId!==deck?.id;
  $("previousButton").hidden=$("nextButton").hidden=!current;
  $("type").hidden=!current||showing||mode!=="reading";
  $("kana").value=""; $("result").textContent="";
  document.querySelector(".buttons").hidden=free()||!current||!showing;
  $("emptyState").querySelector("strong").textContent=!deck?"No decks installed":!free()?"No cards are due":mode==="reading"?"No matching readings":"No difficult cards yet";
  $("emptyMessage").textContent=!deck?"Bring a JSON or ZIP deck, or explore a short practice session.":!free()?emptyText():mode==="reading"?"Use a kanji word followed by kana in parentheses, or add its kana as the example.":"Cards with past lapses or high difficulty will appear here.";
  $("deckMeta").textContent=deck?(free()?studyQueue.length+" cards · Practice only · Schedule unchanged":deck.cards.length+" cards · "+queueSummary()):"";
  const today=record()?.activity?.[StudyPolicy.calendarDayKey()]?.reduce((a,b)=>a+b,0)||0;
  $("eyebrow").textContent=sample?"Sample session":deck?today+" ratings today":"Your daily practice";
  $("stats").hidden=!deck||sample;
  updateButtons();
  if(!current) { $("front").replaceChildren(); $("back").replaceChildren(); return; }
  const position=Math.max(1,studyQueue.indexOf(currentCardId)+1), state=free()?"Practice":fsrsFor(current).state===FSRS.State.New?"New":"Due";
  $("progressCount").textContent=`${position} / ${studyQueue.length}`;
  $("progressState").textContent=state;
  $("progressFill").style.width=`${position/studyQueue.length*100}%`;
  $("progress").setAttribute("aria-label",`Card ${position} of ${studyQueue.length}, ${state}`);
  $("sideLabel").textContent=showing?"Answer":"Front";
  $("card").setAttribute("aria-label",showing?"Answer, tap to show front":"Card, tap to reveal");
  $("front").hidden=showing; $("back").hidden=!showing;
  const reading=mode==="reading"&&Journal.reading(current);
  const target=showing?$("back"):$("front");
  let side=showing?current.back:current.front;
  if(mode==="reverse")side=showing?current.front:{...current.back,example:""};
  if(reading)side=showing?reading.side:{text:reading.word};
  $("sideLabel").textContent=showing?"Answer":reading?"Read in kana":mode==="reverse"?"Recall the front":"Recall the back";
  renderContent(target,side,token);
  if(showing&&(reading||mode==="reverse")){
    const note=document.createElement("div");
    note.className="example-ja";
    const other=reading?.side===current.front?current.back:current.front;
    note.textContent=reading?other.text:current.back.example;
    if(note.textContent)target.append(note);
  }
  if(showing&&!free()){
    const labels=Journal.intervals(fsrsFor(current));
    gradeButtons.forEach((button,i)=>button.querySelector("small").textContent=labels[i]);
  }
}
function renderDeckSelector() {
  $("deckSelect").replaceChildren(); $("deckList").replaceChildren();
  if(!decks.length) $("deckSelect").add(new Option("No decks installed",""));
  for(const item of decks) {
    $("deckSelect").add(new Option(item.title,item.id));
    const li=document.createElement("li"), title=document.createElement("span"), button=document.createElement("button");
    title.textContent=`${item.title} · ${item.cards.length} cards`;
    button.textContent="Delete"; button.className="delete-deck"; button.setAttribute("aria-label",`Delete ${item.title}`);
    button.addEventListener("click",()=>removeDeck(item.id));
    li.append(title,button); $("deckList").append(li);
  }
  $("deckSelect").value=deck?.id||"";
}
function selectDeck(id) {
  if(last&&(last.previous.deckId!==id||progressByDeck.get(id)?.updatedAt!==last.revision))last=null;
  sample=false;mode=$("mode").value="review";
  deck=decks.find(d=>d.id===id)||decks[0]||null;
  currentCardId=null; showing=false;
  preference(SELECTED_DECK_KEY,deck?.id||null);
  renderDeckSelector(); rebuildQueue();
}
async function refresh(preferred=deck?.id||preference(SELECTED_DECK_KEY)) {
  const snapshot=await DeckStorage.snapshot(db);
  decks=snapshot.decks; progressByDeck=new Map(snapshot.progress.map(p=>[p.deckId,p]));
  for(const item of decks) if(progressByDeck.get(item.id)?.schedulerVersion!==DeckStorage.SCHEDULER_VERSION) throw new Error("Unsupported scheduler data. No progress has been changed.");
  selectDeck(preferred);
}
function reveal() { if(!busy&&currentCard()) { showing=!showing; render(); } }
function navigate(direction) {
  if(busy||!studyQueue.length) return;
  const i=studyQueue.indexOf(currentCardId);
  currentCardId=studyQueue[(i+direction+studyQueue.length)%studyQueue.length]; showing=false; render();
}
async function grade(rating) {
  if(free()||busy||!currentCard()||!showing) return;
  busy=true; updateButtons(); setStatus("");
  try { const previous=record(),id=currentCardId;
    const next=await DeckStorage.rate(db,deck.id,id,rating,selectedNewLimit(),new Date(),previous.updatedAt);
    last={previous,id,revision:next.updatedAt}; await refresh(); channel?.postMessage("changed"); }
  catch(error) { setStatus(error.message); await refresh().catch(e=>setStatus(e.message)); }
  finally { busy=false; updateButtons(); }
}
async function importFile(file) {
  if(!file||busy) return;
  busy=true; updateButtons(); $("importStatus").textContent="Importing…";
  try {
    const {deck:incoming,images}=await DeckImport.read(file);
    if(decks.some(d=>d.id===incoming.id)&&!confirm(`Update “${incoming.title}”? Matching card IDs keep their compatible progress. Removed cards and unused images will be deleted.`)) { $("importStatus").textContent="Update cancelled."; return; }
    const result=await DeckStorage.importDeck(db,incoming,images);
    await refresh(incoming.id); channel?.postMessage("changed");
    $("importStatus").textContent=result.updated?"Deck updated. Compatible progress was preserved.":"Deck imported and stored on this device.";
    navigator.storage?.persist?.().catch(()=>{});
  } catch(error) { $("importStatus").textContent=error.message||"Import failed. Existing decks were not changed."; }
  finally { busy=false; $("file").value=""; updateButtons(); }
}
async function removeDeck(id) {
  if(busy) return;
  const target=decks.find(d=>d.id===id);
  if(!target||!confirm(`Delete “${target.title}”, all its images and study progress? This cannot be undone.`)) return;
  busy=true; updateButtons();
  try { await DeckStorage.removeDeck(db,id); await refresh(); channel?.postMessage("changed"); $("importStatus").textContent="Deck, images and progress deleted."; }
  catch(error) { $("importStatus").textContent=error.message; }
  finally { busy=false; updateButtons(); }
}
$("deckSelect").addEventListener("change",()=>selectDeck($("deckSelect").value));
$("newLimitSelect").addEventListener("change",()=>{ preference(NEW_LIMIT_KEY,String(selectedNewLimit())); currentCardId=null; showing=false; rebuildQueue(); });
for(const [dialogId,openId,closeId] of [["helpDialog","helpButton","closeHelpButton"],["decksDialog","manageButton","closeDecksButton"]]) {
  const dialog=$(dialogId);
  $(openId).addEventListener("click",()=>dialog.showModal()); $(closeId).addEventListener("click",()=>dialog.close());
  dialog.addEventListener("click",event=>{if(event.target===dialog) dialog.close();});
}
$("importButton").addEventListener("click",()=>$("file").click());
$("file").addEventListener("change",()=>importFile($("file").files[0]));
$("card").addEventListener("click",reveal);
$("card").addEventListener("keydown",event=>{ if(["Space","Enter"].includes(event.code)){event.preventDefault();event.stopPropagation();reveal();} });
$("previousButton").addEventListener("click",()=>navigate(-1)); $("nextButton").addEventListener("click",()=>navigate(1));
gradeButtons.forEach(button=>button.addEventListener("click",()=>grade(Number(button.dataset.grade))));
document.addEventListener("keydown",event=>{
  if(event.target.matches("input,select,textarea,button,[contenteditable]")||document.querySelector("dialog[open]")||event.repeat) return;
  if(/^[1-4]$/.test(event.key))grade(Number(event.key));
  if(event.code==="Space"){event.preventDefault();reveal();}
  if(event.key==="ArrowRight") navigate(1);
  if(event.key==="ArrowLeft") navigate(-1);
});
async function onRefresh() { if(db&&!busy&&!sample) { busy=true; try { const snapshot=await DeckStorage.snapshot(db); if(snapshot.progress.length!==decks.length||snapshot.progress.some(p=>progressByDeck.get(p.deckId)?.updatedAt!==p.updatedAt)) await refresh(); else if(!free())rebuildQueue(); } catch(error){setStatus(error.message);} finally{busy=false;updateButtons();} } }
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible") onRefresh();});
window.addEventListener("pageshow",onRefresh);
if(channel) channel.onmessage=onRefresh;
window.addEventListener("storage",event=>{if(event.key===NEW_LIMIT_KEY){$("newLimitSelect").value=String(StudyPolicy.validNewLimit(event.newValue));rebuildQueue();}});
async function init() {
  try { db=await DeckStorage.open(); $("newLimitSelect").value=String(StudyPolicy.validNewLimit(preference(NEW_LIMIT_KEY))); await refresh(); }
  catch(error) { render(); setStatus(error.message||"Local storage could not be opened. Please check your browser settings."); }
}


$("mode").onchange=()=>{mode=$("mode").value; currentCardId=null;showing=false;rebuildQueue()};
$("shuffle").onclick=rebuildQueue;
$("type").onsubmit=e=>{
  e.preventDefault();
  const guess=$("kana").value;
  if(!guess.trim()||busy)return;
  const answer=Journal.reading(currentCard()).value;
  reveal();
  $("result").textContent=Journal.kana(guess)===Journal.kana(answer)?"Matches your deck":"You entered "+guess+" · Deck reading "+answer;
};
$("start").onclick=()=>{$("manageButton").click();$("importButton").click()};
$("demo").onclick=()=>{
  sample=true;
  deck=DeckImport.normalize({title:"By the lake",id:"sample",cards:[
    ["Mountain","山 · やま","Yama"],["Lake","湖 · みずうみ","Mizuumi"],["Boat","船 · ふね","Fune"],
    ["Sky","空 · そら","Sora"],["Cloud","雲 · くも","Kumo"]
  ].map(([front,text,example],id)=>({id,front,back:{text,example}}))});
  rebuildQueue();
};
$("exit").onclick=()=>selectDeck();
$("undo").onclick=async()=>{
  if(!last||busy)return;
  const {previous,id,revision}=last;
  busy=true;updateButtons();
  try{
    await DeckStorage.undo(db,previous,revision);last=null;
    await refresh(previous.deckId);currentCardId=id;showing=true;rebuildQueue();
    channel?.postMessage("changed");setStatus("");
  }catch(error){last=null;await refresh();setStatus(error.message)}
  finally{busy=false;updateButtons()}
};
async function backup(file){
  if(busy||!db)return;
  busy=true;updateButtons();
  const label=$("importStatus");
  label.textContent=file?"Checking copy…":"Preparing copy…";
  try{
    if(file){
      const items=await Journal.unpack(file);
      if(!confirm("Add "+items.length+" deck(s) with their progress? Existing decks will be kept.")){label.textContent="Restore canceled.";return}
      const id=await DeckStorage.merge(db,items);
      await refresh(id);channel?.postMessage("changed");label.textContent="Copy restored.";
    }else{
      const a=document.createElement("a");
      a.href=URL.createObjectURL(await Journal.pack(await DeckStorage.archive(db)));
      a.download="Japanese-"+StudyPolicy.calendarDayKey()+".jfc";
      document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
      label.textContent="Keep the .jfc file somewhere safe.";
    }
  }catch(error){label.textContent=error.message}
  finally{busy=false;$("backup").value="";updateButtons()}
}
$("save").onclick=()=>backup();
$("restore").onclick=()=>$("backup").click();
$("backup").onchange=()=>{if($("backup").files.length)backup($("backup").files[0])};
$("stats").onclick=()=>{
  const r=Journal.report(deck,record()),box=$("report");
  const peak=Math.max(1,...r.week.map(d=>d.total));
  const total=r.week.reduce((n,d)=>n+d.total,0),missed=r.week.reduce((n,d)=>n+d.missed,0);
  box.replaceChildren();
  function add(tag,label,parent=box){
    const el=document.createElement(tag);el.textContent=label;parent.append(el);return el;
  }
  add("h3",deck.title);
  add("p",r.introduced+" of "+r.total+" cards introduced · "+r.rated+" lifetime ratings on current cards");
  const bar=add("progress","");bar.max=r.total;bar.value=r.introduced;bar.setAttribute("aria-label","Cards introduced");
  const metrics=add("div","");metrics.className="metrics";
  for(const [value,label] of [[r.week[6].total,"Rated today"],[r.due,"Due now"],[r.tomorrow,"Tomorrow"],[r.estimate===null?"—":r.estimate+"%","Est. recall"]]){
    const cell=add("div","",metrics);add("strong",value,cell);add("small",label,cell);
  }
  add("h3","Last 7 days · "+total+" ratings");
  const chart=add("div","");chart.className="chart";
  for(const d of r.week){
    const col=add("div",d.total,chart);
    add("span","",col).style.height=2+60*d.total/peak+"px";
    add("small",d.date.toLocaleDateString("en-US",{weekday:"short"}),col);
  }
  if(total)add("p",Math.round(100*(total-missed)/total)+"% self-reported recall · "+missed+" rated Again");
  add("p","Daily counts start with this update. Estimated recall uses FSRS for cards in the review stage.").className="muted";
  if(r.hard.length){
    add("button","Practice difficult cards ("+r.hard.length+")").onclick=()=>{
      $("journal").close();$("mode").value="hard";$("mode").onchange();
    };
  }
  if(decks.length>1){
    add("h3","Your library");
    for(const d of decks){
      const p=Journal.report(d,progressByDeck.get(d.id));
      add("button",d.title+" · "+p.due+" due · "+p.introduced+"/"+p.total+" introduced").onclick=()=>{$("journal").close();selectDeck(d.id)};
    }
  }
  $("journal").showModal();
};
const themes=["System","Light","Dark"];
function theme(name){
  document.documentElement.dataset.theme=name;
  $("theme").textContent=["◐","☀","☾"][themes.indexOf(name)];
  $("theme").title="Theme · "+name;
  $("theme").setAttribute("aria-label","Change theme · "+name);
}
theme(themes.find(t=>t===preference("jp-theme"))||"System");
$("theme").onclick=()=>{
  const name=themes[(themes.indexOf(document.documentElement.dataset.theme)+1)%3];
  preference("jp-theme",name);theme(name);
};
init();
