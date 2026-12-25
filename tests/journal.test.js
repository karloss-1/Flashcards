const test=require("node:test"),assert=require("node:assert/strict");
global.FSRS=require("../vendor/ts-fsrs-5.4.1.umd.js");
require("../study-policy.js");require("../storage.js");require("../import.js");require("../journal.js");
const deck=DeckImport.normalize({id:"lake",title:"Lake",cards:[
  {id:1,front:{image:"lake.png"},back:"湖（みずうみ）"},
  {id:2,front:"cloud",back:{text:"雲",example:"Kumo"}}
]});
const now=new Date(2026,11,24,14);
const r={deckId:deck.id,schedulerVersion:DeckStorage.SCHEDULER_VERSION,cards:{
  1:FSRS.fsrs().next(FSRS.createEmptyCard(now),now,4).card,2:FSRS.createEmptyCard(now)
},dailyIntroduction:{date:StudyPolicy.calendarDayKey(now),count:1}};
test("Reading requires kana and accepts katakana",()=>{
 assert.equal(Journal.reading(deck.cards[0]).value,Journal.kana("ミズウミ"));
 assert.equal(Journal.reading(deck.cards[1]),null);
});
test("Earlier decks retain reviews without inventing activity",()=>{
 const report=Journal.report(deck,r,now);
 assert.equal(report.introduced,1);assert.equal(report.estimate,100);
 assert.equal(report.week[6].total,0);
 assert.equal(Journal.intervals(r.cards[2],now).length,4);
 const next=new Date(now);next.setDate(now.getDate()+1);
 const copy=structuredClone(r);copy.cards[1].due=next;
 copy.activity={[StudyPolicy.calendarDayKey(now)]:[1,0,2,0]};
 const active=Journal.report(deck,copy,now);
 assert.equal(active.tomorrow,1);assert.equal(active.week.at(-1).total,3);
});
test("Image deck and review dates round-trip, damaged copies are rejected",async()=>{
 const blob=new Blob(["test"],{type:"image/png"});
 const file=await Journal.pack({decks:[deck],progress:[r],images:[{deckId:deck.id,path:"lake.png",blob}]});
 const [copy]=await Journal.unpack(file);
 assert.deepEqual(copy.deck,deck);assert.deepEqual(copy.progress.cards,r.cards);
 assert.equal(await copy.images.get("lake.png").text(),"test");
 await assert.rejects(Journal.unpack(file.slice(0,-1)));
});
