"use strict";
(function(root){
  const day=StudyPolicy.calendarDayKey;
  const kana=s=>s.normalize('NFKC').replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96)).replace(/\s+/g,'');
  const isKana=s=>/^[\p{Script=Hiragana}\p{Script=Katakana}ー\s]+$/u.test(s)&&s.trim();
  // Only use readings the owner actually supplied. Never guess a kanji reading.
  function reading(card){
    for(const side of [card.back,card.front]){
      const parts=side.text.trim().split(/\s*[·・｜|（(【\[／/\n\t:：—]\s*|\s+/u);
      const word=parts[0];
      if(!/\p{Script=Han}/u.test(word)) continue;
      const value=[parts[1]?.replace(/[】）)\]]+$/u,'')||'',side.example.trim()].find(isKana);
      if(value)return {word,value,side};
    }
    return null;
  }
  function report(deck,r,now=new Date()){
    const known=deck.cards.filter(c=>r.cards[c.id].state!==0);
    const tomorrow=new Date(now);
    tomorrow.setDate(now.getDate()+1);
    const reviews=known.map(c=>r.cards[c.id]);
    const estimates=reviews.filter(c=>c.state===FSRS.State.Review)
      .map(c=>engine.get_retrievability(c,now,false)).filter(Number.isFinite);
    return {
      introduced:known.length,total:deck.cards.length,
      due:reviews.filter(c=>new Date(c.due)<=now).length,
      tomorrow:reviews.filter(c=>day(new Date(c.due))===day(tomorrow)).length,
      rated:reviews.reduce((n,c)=>n+c.reps,0),
      estimate:estimates.length?Math.round(100*estimates.reduce((a,b)=>a+b,0)/estimates.length):null,
      hard:known.filter(c=>r.cards[c.id].lapses>0||r.cards[c.id].difficulty>=7||r.cards[c.id].state===3)
        .sort((a,b)=>r.cards[b.id].difficulty-r.cards[a.id].difficulty),
      week:Array.from({length:7},(_,i)=>{
        const date=new Date(now);date.setDate(now.getDate()+i-6);
        const ratings=r.activity?.[day(date)]||[0,0,0,0];
        return {date,total:ratings.reduce((a,b)=>a+b,0),missed:ratings[0]};
      })
    };
  }
  const engine=FSRS.fsrs();
  function intervals(card,now=new Date()){
    const planned=engine.repeat({...card},now);
    return [1,2,3,4].map(i=>{
      const minutes=(planned[i].card.due-now)/60000;
      if(minutes<60)return Math.max(1,Math.round(minutes))+' min';
      if(minutes<1440)return Math.round(minutes/60)+' hr';
      const days=Math.round(minutes/1440);
      return days+(days===1?' day':' days');
    });
  }

  // One length-prefixed JSON header followed by the original blobs, without base64 expansion.
  async function checksum(blob){
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))).join('.');
  }
  async function pack({decks,progress,images}){
    const files=[];
    const manifest={format:'JapaneseFlashcards/1',created:new Date(),decks,progress,images:[]};
    for(const {deckId,path,blob} of images){
      manifest.images.push({deckId,path,size:blob.size,type:blob.type,digest:await checksum(blob)});
      files.push(blob);
    }
    const header=new TextEncoder().encode(JSON.stringify(manifest));
    const size=new DataView(new ArrayBuffer(4));
    size.setUint32(0,header.length);
    const hash=await crypto.subtle.digest('SHA-256',header);
    return new Blob([size,hash,header,...files],{type:'application/octet-stream'});
  }
  async function unpack(file){
    const check=ok=>{if(!ok)throw Error('This copy is incomplete or incompatible. Your library has not changed.')};
    const size=new DataView(await file.slice(0,4).arrayBuffer()).getUint32(0);
    let offset=36+size;
    check(size>0&&offset<=file.size);
    const header=await file.slice(36,offset).arrayBuffer();
    const expected=new Uint8Array(await file.slice(4,36).arrayBuffer());
    const actual=new Uint8Array(await crypto.subtle.digest('SHA-256',header));
    check(expected.every((v,i)=>v===actual[i]));
    const data=JSON.parse(new TextDecoder().decode(header));
    check(data.format==='JapaneseFlashcards/1'&&Array.isArray(data.decks)&&data.decks.length&&
      Array.isArray(data.progress)&&data.progress.length===data.decks.length&&Array.isArray(data.images));
    const map=new Map();
    const count=n=>Number.isSafeInteger(n)&&n>=0&&n<1e9;
    const date=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
    const validDay=s=>typeof s==='string'&&s.length===10&&date(s+'T00:00:00.000Z');
    for(const raw of data.decks){
      const deck=DeckImport.normalize(raw);
      check(!map.has(deck.id));
      const r=data.progress.find(x=>x.deckId===deck.id);
      check(r?.schedulerVersion===DeckStorage.SCHEDULER_VERSION && Object.keys(r.cards).length===deck.cards.length);
      for(const {id} of deck.cards){
        const c=r.cards[id];
        check(Object.hasOwn(r.cards,id)&&date(c.due)&&[0,1,2,3].includes(c.state));
        check(['reps','lapses','elapsed_days','scheduled_days','learning_steps'].every(k=>count(c[k])));
        check(c.lapses<=c.reps&&Number.isFinite(c.difficulty)&&c.difficulty>=0&&c.difficulty<=10&&
          Number.isFinite(c.stability)&&c.stability>=0&&c.stability<=1e8);
        check(c.state===0?c.reps===0&& !c.last_review:date(c.last_review)&&c.last_review<=c.due&&c.reps>0);
        c.due=new Date(c.due); c.last_review=c.last_review?new Date(c.last_review):undefined;
      }
      if(r.dailyIntroduction)check(validDay(r.dailyIntroduction.date)&&count(r.dailyIntroduction.count)&&r.dailyIntroduction.count<=15);
      r.activity ||= {};
      check(typeof r.activity==='object'&&!Array.isArray(r.activity));
      for(const [d,v] of Object.entries(r.activity))check(validDay(d)&&Array.isArray(v)&&v.length===4&&v.every(count));
      map.set(deck.id,{deck,progress:r,images:new Map()});
    }
    for(const {deckId,path,size,type,digest} of data.images){
      const item=map.get(deckId);
      check(item&&count(size)&&offset+size<=file.size&&item.deck.imagePaths.includes(path)&&!item.images.has(path));
      check(!type||/^image\/(png|jpeg|webp|gif|svg\+xml)$/.test(type)||type==='application/octet-stream');
      const blob=file.slice(offset,offset+size,type||'');
      check(await checksum(blob)===digest);
      item.images.set(path,blob);
      offset+=size;
    }
    check(offset===file.size);
    for(const item of map.values())check(item.images.size===item.deck.imagePaths.length);
    return [...map.values()];
  }
  root.Journal={reading,kana,intervals,report,pack,unpack};
})(globalThis);
