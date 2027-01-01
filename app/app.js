{
const $=i=>document.getElementById(i);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const norm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/ς/g,'σ');
const pad=n=>String(n).padStart(2,'0');
const local=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fmt=(s,o)=>new Date(s).toLocaleString('el-GR',o);
const long=s=>fmt(s,{day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const DEF=['Αναμνήσεις','Λεγόμενα','Πράξεις','Ιδέες','Πρόσωπα','Να θυμηθώ'];
const COL=['#f2a7c3','#ffc83d','#8fd0c4','#b9a5ee','#ff9b73','#8fc1f0','#d6cf6b','#d9a6dd'];
const REP={DAILY:'κάθε μέρα',WEEKLY:'κάθε εβδομάδα',MONTHLY:'κάθε μήνα',YEARLY:'κάθε χρόνο'};
const M=window.mnimi;
let settings={},all=[],isOpen=false;
let editing=null,stash=null,stashPhotos=[],photos=[],busy=false;
let pick='',shown=10,undo=null;

const msg=(t,bad)=>{$('msg').textContent=t;$('msg').className=bad?'bad':''};
const errText=e=>/ENOSPC|quota/i.test(e?.message+e?.name)?'Ο χώρος της συσκευής γέμισε.':/EACCES|EPERM|EBUSY/.test(e?.message)?'Τα Windows δεν άφησαν την εγγραφή σε αυτόν τον φάκελο.':'Κάτι δεν πήγε καλά. Δοκίμασε ξανά.';

/* ---------- πρόχειρο ---------- */
const draft=()=>({text:$('text').value,folder:$('folder').value,at:$('at').value,remind:$('remind').value,repeat:$('repeat').value,editing:editing&&{id:editing.id},stash});
let kt;
const keep=()=>{clearTimeout(kt);kt=setTimeout(()=>{if(isOpen)M.draft(draft()).catch(()=>{})},500)}; // και το πρόχειρο μένει κρυπτογραφημένο
function fill(d){
  $('text').value=d.text||'';$('at').value=d.at||'';$('remind').value=d.remind||'';$('repeat').value=d.repeat||'';
  if(d.folder){if(![...$('folder').options].some(o=>o.value===d.folder))$('folder').add(new Option(d.folder,d.folder));$('folder').value=d.folder}
  $('replabel').hidden=!$('remind').value;if(d.at||d.remind)$('extra').open=true;
}
function mode(){
  $('textlabel').textContent=editing?'Διόρθωση καταγραφής':'Τι θέλεις να θυμάσαι;';
  $('cancel').hidden=!editing;$('submit').textContent=editing?'Αποθήκευση αλλαγών':'Αποθήκευση';
}
function clearForm(){
  photos.forEach(p=>p.src?.startsWith('blob:')&&URL.revokeObjectURL(p.src));
  photos=stashPhotos;stashPhotos=[];editing=null;fill(stash||{folder:$('folder').value});stash=null;mode();thumbs();keep();
}

/* ---------- δεδομένα ---------- */
const sort=()=>all.sort((a,b)=>a.at<b.at?1:a.at>b.at?-1:0);
async function put(e){const r=await M.put(e);all=all.filter(x=>x.id!==r.id);all.push(r);sort();render();syncSoon();return r}
const folders=()=>[...new Set([...DEF,...(settings.folders||[]),...all.map(e=>e.folder)])].filter(Boolean);
const color=f=>COL[Math.max(0,folders().indexOf(f))%COL.length];

/* ---------- υπενθυμίσεις ---------- */
function next(e){
  const d=new Date(e.remind),n=new Date(),day=d.getDate(),mon=d.getMonth(),start=new Date(d);
  for(let i=1;i<20000;i++){
    const x=new Date(start);
    if(e.repeat==='DAILY')x.setDate(start.getDate()+i);
    else if(e.repeat==='WEEKLY')x.setDate(start.getDate()+7*i);
    else if(e.repeat==='MONTHLY'){x.setDate(1);x.setMonth(mon+i);if(new Date(x.getFullYear(),x.getMonth()+1,0).getDate()<day)continue;x.setDate(day)}
    else{x.setFullYear(start.getFullYear()+i);if(x.getDate()!==day)continue}
    if(x>n)return local(x);
  }
  return e.remind;
}
const stampCal=s=>s.replace(/[-:]/g,'')+'00';
const endCal=s=>{const d=new Date(s);d.setMinutes(d.getMinutes()+15);return stampCal(local(d))};
const title=e=>(e.text||'Υπενθύμιση').split('\n')[0].slice(0,90);
function fold(l){ // έως 75 bytes ανά γραμμή
  const out=[];let cur='',n=0;const te=new TextEncoder();
  for(const c of l){const b=te.encode(c).length;if(n+b>73){out.push(cur);cur=' ';n=1}cur+=c;n+=b}
  out.push(cur);return out.join('\r\n');
}
function ics(e){
  const t=s=>s.replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/([,;])/g,'\\$1');
  const now=new Date().toISOString().replace(/[-:]|\.\d+/g,'');
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Mnimi//EL','BEGIN:VEVENT','UID:'+e.id+'@mnimi','DTSTAMP:'+now,'DTSTART:'+stampCal(e.remind),'DTEND:'+endCal(e.remind),...(e.repeat?['RRULE:FREQ='+e.repeat]:[]),'SUMMARY:'+t(title(e)),'DESCRIPTION:'+t(e.text||''),'BEGIN:VALARM','ACTION:DISPLAY','TRIGGER:PT0S','DESCRIPTION:'+t(title(e)),'END:VALARM','END:VEVENT','END:VCALENDAR',''].map(fold).join('\r\n');
}

/* ---------- εμφάνιση ---------- */
const key=e=>`data-id="${esc(e.id)}"`;
function renderNow(){
  const n=new Date(),now=local(n);
  const op=all.filter(e=>e.remind&&!e.done);$('hmem').textContent=all.length;$('hopen').textContent=op.length;$('hlate').className=op.some(e=>e.remind<=now)?'hot':'';
  const r=all.filter(e=>e.remind&&!e.done).sort((a,b)=>a.remind<b.remind?-1:1);
  const html=r.slice(0,12).map(e=>{const due=e.remind<=now;return `<div class="item ${due?'due':''}" ${key(e)}><small>${due?'Ήρθε η ώρα: ':''}${esc(long(e.remind))}${REP[e.repeat]?', '+REP[e.repeat]:''}</small><p>${esc(title(e))}</p><div class="row"><button class="link" data-a="done">${e.repeat?'Έγινε, πάμε στην επόμενη':'Έγινε'}</button><button class="link" data-a="ics">${M.web?'Στο Ημερολόγιο, για να χτυπήσει':'Αρχείο για το ημερολόγιο του iPhone'}</button></div></div>`}).join('')+(r.length>12?`<p class="none">και ${r.length-12} ακόμη αργότερα</p>`:'');
  const h1=html||'<p class="none">Καμία εκκρεμότητα. Βάλε ώρα στο «Θύμισέ μου» και θα εμφανιστεί εδώ. '+(M.web?'Για να χτυπήσει η συσκευή σου, πέρασέ την και στο Ημερολόγιο.':'Ο υπολογιστής πρέπει να είναι ανοιχτός για να χτυπήσει.')+'</p>';
  const old=all.filter(e=>e.at.slice(5,10)===now.slice(5,10)&&e.at.slice(0,4)<now.slice(0,4));
  const h2=old.slice(0,8).map(e=>{const k=n.getFullYear()-+e.at.slice(0,4);return `<div class="item"><small>Πριν από ${k} ${k===1?'χρόνο':'χρόνια'}, ${esc(e.folder)}</small><p>${esc(e.text.length>280?e.text.slice(0,280)+'…':e.text||'Φωτογραφία')}</p></div>`}).join('')||'<p class="none">Τίποτα ακόμη για τη σημερινή μέρα. Ό,τι γράφεις τώρα θα το ξαναβρείς εδώ του χρόνου.</p>';
  $('now').hidden=!r.length&&!old.length;$('reminders').parentNode.hidden=!r.length;$('onthis').parentNode.hidden=!old.length;
  if(renderNow.a!==h1)$('reminders').innerHTML=renderNow.a=h1;
  if(renderNow.b!==h2)$('onthis').innerHTML=renderNow.b=h2;
}
function match(){
  const q=norm($('q').value).split(/\s+/).filter(Boolean),y=$('year').value;
  return all.filter(e=>(!pick||e.folder===pick)&&(!y||e.at.startsWith(y))&&q.every(w=>norm(e.text+' '+e.folder).includes(w)));
}
function renderList(){
  const m=match(),f=pick||'Η μνήμη σου';
  $('listtitle').textContent=all.length?`${f} (${m.length})`:f;
  let month='';
  $('list').innerHTML=m.slice(0,shown).map(e=>{
    const mo=fmt(e.at,{month:'long',year:'numeric'});
    return (mo!==month?`<h3 class="month">${esc(month=mo)}</h3>`:'')+`<article class="entry" ${key(e)}><time datetime="${esc(e.at)}">${esc(fmt(e.at,{weekday:'short',day:'numeric',month:'short'}))}<small>${esc(e.at.slice(11,16))}</small></time><div>${e.text?`<p>${esc(e.text)}</p>`:''}${e.photos?.length?`<div class="pics">${e.photos.map(i=>`<button data-big="${esc(i)}" aria-label="Μεγέθυνση φωτογραφίας"><img loading="lazy" alt="Φωτογραφία της καταγραφής" data-p="${esc(i)}"></button>`).join('')}</div>`:''}${M.file&&e.files?.length?`<div class="row">${e.files.map(f=>`<button class="link" data-file="${esc(f.id)}" data-name="${esc(f.name)}">Άνοιγμα: ${esc(f.name)}</button>`).join('')}</div>`:''}<div class="row"><span class="tag" style="--c:${color(e.folder)}">${esc(e.folder)}</span><button class="link" data-a="edit">Διόρθωση</button><button class="link" data-a="del">Διαγραφή</button></div></div></article>`}).join('')
    ||`<p class="none">${all.length?'Δεν βρέθηκε κάτι με αυτά τα φίλτρα.':'Το αρχείο σου είναι άδειο. Γράψε την πρώτη καταγραφή στο πάνω μέρος της σελίδας.'}</p>`;
  hydrate();
  $('more').hidden=m.length<=shown;
  $('dropf').hidden=!(pick&&(settings.folders||[]).includes(pick)&&!all.some(e=>e.folder===pick));
}
function render(){
  const fs=folders(),cur=$('folder').value||fs[0];
  $('folder').innerHTML=(fs.includes(cur)?fs:[...fs,cur]).map(f=>`<option>${esc(f)}</option>`).join('');$('folder').value=cur;
  $('folders').innerHTML=fs.map(f=>{const n=all.filter(e=>e.folder===f).length;return `<button class="folder" style="--c:${color(f)}" aria-pressed="${pick===f}" data-f="${esc(f)}"><b>${esc(f)}</b><span>${n} ${n===1?'καταγραφή':'καταγραφές'}</span></button>`}).join('');
  const y=$('year').value,ys=[...new Set(all.map(e=>e.at.slice(0,4)))];
  $('year').innerHTML='<option value="">Όλα</option>'+ys.map(x=>`<option>${esc(x)}</option>`).join('');$('year').value=ys.includes(y)?y:'';
  renderNow();renderList();
  backNote();
}

/* ---------- φωτογραφίες ---------- */
const see=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){see.unobserve(e.target);load(e.target)}},{rootMargin:'400px'});
async function load(i,id=i.dataset.p){try{i.src=await M.photoUrl(id)}catch{i.alt='Η φωτογραφία δεν διαβάζεται'}}
function hydrate(){for(const i of document.querySelectorAll('img[data-p]:not([src])'))see.observe(i)}
function thumbs(){
  $('thumbs').innerHTML=photos.map((p,i)=>`<div><img alt="Φωτογραφία ${i+1}" ${p.src?`src="${esc(p.src)}"`:`data-p="${esc(p.id)}"`}><button type="button" data-i="${i}" aria-label="Αφαίρεση φωτογραφίας ${i+1}"><span>×</span></button></div>`).join('');hydrate();
}
async function shrink(f){
  try{
    const b=await createImageBitmap(f,{imageOrientation:'from-image'}),k=Math.min(1,2000/Math.max(b.width,b.height));
    const c=document.createElement('canvas');c.width=b.width*k;c.height=b.height*k;
    const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(b,0,0,c.width,c.height);
    const o=await new Promise(r=>c.toBlob(r,'image/jpeg',.86));if(o)return o;
  }catch{}
  return /^image\/(jpeg|png|gif|webp)$/.test(f.type)?f:null;
}
async function addFiles(fs){
  let bad=0;
  for(const f of fs){if(!f.type.startsWith('image/')){bad++;continue}const b=await shrink(f);if(b)photos.push({blob:b,src:URL.createObjectURL(b)});else bad++}
  thumbs();if(bad)msg('Κάποιο αρχείο δεν διαβάζεται ως εικόνα. Δοκίμασε JPEG ή PNG.',true);
}

/* ---------- ενέργειες ---------- */
$('form').onsubmit=async ev=>{
  ev.preventDefault();if(busy||$('submit').disabled)return;
  const text=$('text').value.trim();
  if(!text&&!photos.length){msg('Γράψε κάτι ή βάλε μια φωτογραφία.',true);$('text').focus();return}
  busy=true;$('submit').disabled=true;msg('Αποθηκεύω…');
  const was=editing,f={at:$('at').value,remind:$('remind').value,repeat:$('repeat').value,folder:$('folder').value};
  try{
    for(const p of photos)if(!p.id)p.id=await M.photo(await p.blob.arrayBuffer());
    const now=new Date();
    const e={text,folder:f.folder,at:f.at||(was?was.at:local(now)),created:was?.created||now.toISOString(),photos:photos.map(p=>p.id)};
    if(was){e.edited=now.toISOString();if(was.files)e.files=was.files;if(was.from)e.from=was.from}
    if(f.remind){e.remind=f.remind;e.repeat=f.repeat;e.done=was?.remind===f.remind?!!was.done:false}
    if(was)e.id=was.id;
    await put(e);
    clearForm();
    msg(`Αποθηκεύτηκε στον φάκελο «${e.folder}».`);
  }catch(x){msg('Δεν αποθηκεύτηκε. '+errText(x)+' Το κείμενό σου είναι ακόμη εδώ.',true)}
  busy=false;$('submit').disabled=false;
};
$('form').addEventListener('input',()=>{$('replabel').hidden=!$('remind').value;keep()});
$('cancel').onclick=()=>{clearForm();msg('')};
$('photo').onclick=()=>$('file').click();
$('file').onchange=async()=>{await addFiles([...$('file').files]);$('file').value=''};
$('text').addEventListener('paste',e=>{const f=[...e.clipboardData.files];if(f.length){e.preventDefault();addFiles(f)}});
$('thumbs').onclick=e=>{const b=e.target.closest('button');if(b&&!busy){photos.splice(+b.dataset.i,1);thumbs()}};

function find(el){const k=el.closest('[data-id]');return k&&all.find(e=>e.id===k.dataset.id)}
function flushUndo(){if(!undo)return;clearTimeout(undo.t);undo=null;$('toast').hidden=true}
document.addEventListener('click',async ev=>{
  const b=ev.target.closest('[data-a]');if(!b)return;const e=find(b);if(!e)return;
  try{
    if(b.dataset.a==='edit'){
      if(!editing){const d=draft();stash=d.text.trim()||photos.length?{...d,stash:null,editing:null}:null;stashPhotos=photos}
      editing=e;photos=(e.photos||[]).map(id=>({id}));
      fill(e);mode();thumbs();keep();msg('');$('form').scrollIntoView({block:'start'});$('text').focus({preventScroll:true});
    }else if(b.dataset.a==='del'){
      b.disabled=true;await M.del(e.id);all=all.filter(x=>x!==e);render();flushUndo();syncSoon();
      if(editing?.id===e.id)clearForm();
      undo={e,t:setTimeout(flushUndo,10000)};$('toast').firstElementChild.textContent='Η καταγραφή διαγράφηκε.';$('toast').hidden=false;
    }else if(b.dataset.a==='done'){
      b.disabled=true;await put({...e,...(e.repeat?{remind:next(e)}:{done:true})});
    }else if(b.dataset.a==='ics'){
      if(await M.ics(ics(e))&&!M.web){msg('Στείλε το αρχείο στον εαυτό σου και άνοιξέ το στο iPhone. Έτσι μπαίνει στο Ημερολόγιο.');$('msg').scrollIntoView({block:'center'})};
    }
  }catch(x){b.disabled=false;msg(errText(x),true);$('msg').scrollIntoView({block:'center'})}
});
$('toast').lastElementChild.onclick=async()=>{
  if(!undo)return;const u=undo;clearTimeout(u.t);undo=null;
  try{await put(u.e);$('toast').hidden=true}
  catch{undo={e:u.e,t:setTimeout(flushUndo,10000)};$('toast').firstElementChild.textContent='Δεν επανήλθε. Δοκίμασε ξανά.'}
};
$('folders').onclick=e=>{const b=e.target.closest('[data-f]');if(!b)return;const f=b.dataset.f;pick=pick===f?'':f;shown=10;if(pick&&!editing)$('folder').value=pick;render();$('folders').querySelector(`[data-f="${CSS.escape(f)}"]`)?.focus()};
async function saveSettings(d){settings=await M.settings({...settings,...d})}
$('addf').onsubmit=async e=>{
  e.preventDefault();const f=$('newf').value.trim().replace(/\s+/g,' ');if(!f)return;
  const have=folders().find(x=>norm(x)===norm(f));
  try{if(!have)await saveSettings({folders:[...(settings.folders||[]),f]});$('newf').value='';pick=have||f;if(!editing)$('folder').value=pick;render();if(!editing)$('folder').value=pick}
  catch(x){msg(errText(x),true);$('msg').scrollIntoView({block:'center'})}
};
$('dropf').onclick=async()=>{try{const f=pick;await saveSettings({folders:settings.folders.filter(x=>x!==f)});pick='';render()}catch(x){msg(errText(x),true)}};
$('q').oninput=$('year').onchange=()=>{shown=10;renderList()};
$('more').onclick=()=>{shown+=20;renderList()};

/* ---------- εξαγωγή ---------- */
const ext=new Map();
const block=e=>[`[${long(e.at)}]  ${e.folder}`,e.text,...(e.photos?.length?['Φωτογραφίες: '+e.photos.map(i=>ext.get(i)||'στη σελίδα').join(', ')]:[]),...(e.remind?[`Υπενθύμιση: ${long(e.remind)}${REP[e.repeat]?' ('+REP[e.repeat]+')':''}${e.done?', έγινε':''}`]:[])].filter(Boolean).join('\r\n').replace(/\r?\n/g,'\r\n');
function toText(list,head){
  let y='',out='\ufeff'+head+'\r\nΑντίγραφο: '+long(local(new Date()))+'\r\nΚαταγραφές: '+list.length+'\r\n';
  for(const e of [...list].reverse()){if(e.at.slice(0,4)!==y)out+=`\r\n\r\n========== ${y=e.at.slice(0,4)} ==========\r\n`;out+='\r\n'+block(e)+'\r\n'}
  return out;
}
const safe=s=>s.replace(/[\\/:*?"<>|.]/g,'-').trim()||'Φάκελος';
function backNote(){
  const t=settings.lastBackup,d=t?Math.floor((Date.now()-new Date(t))/864e5):0;
  $('backmsg').textContent=t?`Τελευταίο κλειδωμένο αντίγραφο: ${long(t)}.${d>=5?' Ώρα για νέο.':''}`:'Δεν έχεις κρατήσει ακόμη αντίγραφο.';
  const ms=x=>+new Date(x)||0,mods=all.map(e=>ms(e.mod)).filter(Boolean),from=t?ms(t):Math.min(...mods),days=Math.floor((Date.now()-from)/864e5),fresh=mods.some(x=>x>from+60000)||!t&&mods.length; // μόνο αν υπάρχει κάτι καινούργιο
  $('savebar').hidden=!fresh||days<5||settings.later===local(new Date()).slice(0,10);$('savetxt').textContent=t?`Πέρασαν ${days} μέρες από το τελευταίο αντίγραφο.`:'Δεν έχεις κρατήσει ακόμη αντίγραφο.';
}
$('sgo').onclick=()=>$('backup').click();$('slater').onclick=async()=>{try{await saveSettings({later:local(new Date()).slice(0,10)})}catch{}backNote()};
$('backup').onclick=async()=>{try{const p=await M.backup();if(p){await saveSettings({lastBackup:local(new Date())});backNote();$('backmsg').textContent+=' Ανοίγει μόνο με τον κωδικό σου.'}}catch(x){$('backmsg').textContent='Το αντίγραφο δεν έγινε. '+errText(x)}};
$('txt').onclick=async()=>{ext.clear();try{const p=await M.text(toText(all,'Η ΜΝΗΜΗ ΜΟΥ'));if(p)$('savemsg').textContent=M.web?'Το αρχείο δόθηκε.':'Αποθηκεύτηκε: '+p}catch(x){$('savemsg').textContent='Δεν αποθηκεύτηκε. '+errText(x)}};
$('zip').onclick=async()=>{
  $('zip').disabled=true;ext.clear();
  try{
    const files=[];
    for(const e of all)(e.photos||[]).forEach((i,n)=>{const name=`Φωτογραφίες/${e.at.slice(0,16).replace('T','_').replace(':','-')}_${i.slice(0,6)}_${n+1}.${(e.types||{})[i]||'jpg'}`;ext.set(i,name);files.push({name,photo:i})});
    for(const e of all)(e.files||[]).forEach(f=>files.push({name:`Αρχεία/${f.id.slice(0,6)}_${f.name.replace(/[\\/:*?"<>|]/g,'_')}`,photo:f.id}));
    files.push({name:'Όλα.txt',text:toText(all,'Η ΜΝΗΜΗ ΜΟΥ')});
    for(const f of new Set(all.map(e=>e.folder)))for(const y of new Set(all.filter(e=>e.folder===f).map(e=>e.at.slice(0,4))))
      files.push({name:`${safe(f)}/${y}.txt`,text:toText(all.filter(e=>e.folder===f&&e.at.startsWith(y)),f+' '+y)});
    const r=await M.folder(files);
    if(r)$('savemsg').textContent=(M.web?'Το αρχείο δόθηκε':'Αποθηκεύτηκε: '+r.path)+(r.miss?`. Έλειψαν ${r.miss} φωτογραφίες που δεν διαβάζονται.`:'');
  }catch(x){$('savemsg').textContent='Η εξαγωγή δεν ολοκληρώθηκε. '+errText(x)}
  $('zip').disabled=false;
};
document.addEventListener('click',e=>{const b=e.target.closest('[data-big]');if(b){load($('big').firstElementChild,b.dataset.big);$('big').showModal()}});
document.addEventListener('click',async e=>{const b=e.target.closest('[data-file]');if(!b)return;b.disabled=true;try{await M.file(b.dataset.file,b.dataset.name)}catch{b.textContent='Το αρχείο δεν διαβάζεται'}b.disabled=false});
$('big').onclick=()=>$('big').close();
$('gomem').onclick=()=>$('listtitle').scrollIntoView();$('hlate').onclick=()=>$('now').scrollIntoView();
$('orb').onclick=()=>{$('filters').scrollIntoView({block:'start'});$('q').focus({preventScroll:true})};

/* ---------- υδρόγειος και ώρα ---------- */
let turn=null,lastG=0;const calm=matchMedia('(prefers-reduced-motion:reduce)'),put1=(i,t)=>{if($(i).textContent!==t)$(i).textContent=t};
function tick(){const d=new Date();put1('clock',pad(d.getHours())+':'+pad(d.getMinutes()));put1('date',d.toLocaleDateString('el-GR',innerWidth<600?{weekday:'short',day:'numeric',month:'short'}:{weekday:'long',day:'numeric',month:'long'}));put1('town',settings.place?.name||'Πού είσαι;')}
function spin(){const p=settings.place;turn={lon:p?p.lon:15,lat:p?Math.max(-50,Math.min(50,p.lat-8)):20}}
function globeTick(t){requestAnimationFrame(globeTick);if(!isOpen||document.hidden||!turn||t-lastG<40)return;lastG=t;turn.t0??=t;const p=settings.place,k=calm.matches?1:Math.min(1,(t-turn.t0)/2600);if(k===1&&(calm.matches||!p)){if(turn.still)return;turn.still=true}Globe.draw(turn.lon-200*(1-k)**3,turn.lat,calm.matches?.35:t%2200/2200,$('globe'),1,p)}
function near(){const p=settings.place;$('near').hidden=!p;if(p)Globe.draw(p.lon,p.lat,.35,$('near'),5,p)}
async function setPlace(p){await saveSettings({place:p});spin();tick();$('geodlg').close()}
$('towns').append(...Globe.TOWNS.map(t=>new Option(t.name)));
$('geo').onclick=()=>{$('gtown').value='';$('gmsg').textContent='';near();$('geodlg').showModal()};$('gx').onclick=()=>$('geodlg').close();
$('geoform').onsubmit=async e=>{e.preventDefault();const v=norm($('gtown').value).trim(),t=v&&Globe.TOWNS.find(t=>norm(t.name)===v);if(!t)return $('gmsg').textContent=v?'Δεν την έχω στη λίστα. Γράψε την πιο κοντινή μεγάλη πόλη ή πάτα «Βρες με».':'Γράψε μια πόλη ή πάτα «Βρες με».';try{await setPlace(t)}catch(x){$('gmsg').textContent=errText(x)}};
$('gfind').onclick=()=>{if(!navigator.geolocation)return $('gmsg').textContent='Η συσκευή δεν δίνει τη θέση. Γράψε την πόλη.';$('gmsg').textContent='Ψάχνω τη θέση σου…';navigator.geolocation.getCurrentPosition(async({coords:c})=>{
  const far=t=>Math.hypot(t.lat-c.latitude,(t.lon-c.longitude)*Math.cos(c.latitude*Math.PI/180))*111,n=Globe.TOWNS.reduce((a,b)=>far(b)<far(a)?b:a),km=far(n);
  try{await setPlace({name:km<8?n.name:km<80?'Κοντά: '+n.name:'Εδώ',lat:+c.latitude.toFixed(2),lon:+c.longitude.toFixed(2)})}catch(x){$('gmsg').textContent=errText(x)}
},()=>{$('gmsg').textContent='Δεν πήρα άδεια ή δεν βρέθηκε η θέση. Γράψε την πόλη.'},{timeout:20000,maximumAge:6e5})};
setInterval(()=>{if(isOpen)tick()},1000);requestAnimationFrame(globeTick);

/* ---------- επαφές ---------- */
const P=globalThis.MnimiVault;if(!P?.vcard)$('people').hidden=true;
function renderPeople(){
  const l=settings.contacts||[],q=$('pq').value.trim(),m=q?P.findPeople(l,q):l;$('pql').hidden=$('pdel').hidden=!l.length;
  $('plist').innerHTML=m.slice(0,q?40:8).map(c=>`<div class="item"><p><b>${esc(c.n)}</b></p><div class="row">${c.t.map(t=>`<a class="link" href="tel:${esc(t.replace(/[^\d+*#]/g,''))}">${esc(t)}</a>`).join('')}${c.e.map(e=>`<a class="link" href="mailto:${esc(encodeURIComponent(e).replace('%40','@'))}">${esc(e)}</a>`).join('')}</div></div>`).join('')+(l.length?`<p class="none">${q?m.length?'':'Δεν βρέθηκε.':l.length+' επαφές. Γράψε όνομα για να βρεις κάποια.'}</p>`:'');
}
$('pq').oninput=renderPeople;$('pin').onclick=()=>$('pf').click();
$('people').querySelector('details').ontoggle=()=>{if(P?.vcard)renderPeople()};
$('pf').onchange=async()=>{const f=$('pf').files[0];$('pf').value='';if(!f)return;const h=t=>$('pmsg').textContent=t;h('Διαβάζω…');try{const n=P.vcard(await f.arrayBuffer());if(!n.length)return h('Δεν βρήκα επαφές σε αυτό το αρχείο.');await saveSettings({contacts:P.people(settings.contacts,n)});renderPeople();h(`Μπήκαν ${n.length} επαφές, κλειδωμένες μαζί με τα υπόλοιπα.`)}catch(x){h(errText(x))}};
$('pdel').onclick=async()=>{const b=$('pdel');if(!b.dataset.s){b.dataset.s=1;b.textContent='Σίγουρα; Πάτα ξανά';return}delete b.dataset.s;b.textContent='Σβήσε όλες τις επαφές από εδώ';try{await saveSettings({contacts:[]});renderPeople();$('pmsg').textContent='Σβήστηκαν από εδώ. Στο κινητό σου μένουν όπως ήταν.'}catch(x){$('pmsg').textContent=errText(x)}};

/* ---------- ο υπολογιστής του σπιτιού ---------- */
let syncing=null,syncT,hfound=[];const H=M.home,hm=t=>$('homemsg').textContent=t;
function renderHome(){if(!H)return;$('home').hidden=false;const on=!!settings.home;$('homeform').hidden=on;$('homeon').hidden=!on;if(on&&!syncing)hm(settings.home.at?'Τελευταίος συγχρονισμός: '+long(settings.home.at):'')}
function syncHome(ask){if(!H||!isOpen||!settings.home||!navigator.onLine){if(ask)hm('Χρειάζεται ίντερνετ.');return}
  return syncing??=(async()=>{const was=settings.home;try{hm('Συγχρονίζω…');const r=await H.sync(was,hm);if(!isOpen||settings.home?.token!==was.token)return;
      await saveSettings({home:{...settings.home,hash:r.hash,at:local(new Date())},...(r.contacts?.length&&P?.people&&{contacts:P.people(settings.contacts,r.contacts)})});
      if(r.changed){all=(await M.list()).entries;sort();render()}renderPeople();syncing=null;renderHome();if(r.missed)hm(`Έγινε, αλλά ${r.missed} εικόνες ή αρχεία δεν ήρθαν ακόμη.`)}
    catch(x){if(isOpen)hm(x.http===401?'Ο υπολογιστής δεν αναγνωρίζει πια αυτή τη συσκευή. Πάτα «Αποσύνδεση» και σύνδεσέ την ξανά.':'Ο υπολογιστής δεν απαντά τώρα. Θα ξαναδοκιμάσω μόνο μου.'+(settings.home?.at?' Τελευταίος συγχρονισμός: '+long(settings.home.at):'')+(ask?' Δες αν είναι ανοιχτός και αν είναι συνδεδεμένο το Tailscale.':''))}finally{syncing=null}})()}
const syncSoon=()=>{clearTimeout(syncT);syncT=setTimeout(()=>{if(!editing)syncHome()},6000)};
$('homeform').onsubmit=async e=>{e.preventDefault();hm('Συνδέω…');try{const h=await H.pair($('haddr').value,$('hcode').value);await saveSettings({home:h});$('hcode').value='';renderHome();syncHome(true)}catch(x){hm(x.http===400?'Η διεύθυνση τελειώνει σε .ts.net. Δες την στο παράθυρο του υπολογιστή.':x.http===403?'Λάθος κωδικός, ή πέρασαν τα 15 λεπτά. Βγάλε καινούργιο στον υπολογιστή.':x.http===429?'Πολλές προσπάθειες. Περίμενε ένα τέταρτο.':'Δεν βρίσκω τον υπολογιστή. Δες αν είναι ανοιχτός και αν είναι συνδεδεμένο το Tailscale εδώ και εκεί.')}};
$('hsync').onclick=()=>syncHome(true);$('hoff').onclick=async()=>{await saveSettings({home:null});renderHome();hm('Αποσυνδέθηκε. Ό,τι έχεις εδώ μένει εδώ.')};
let hqt;$('hq').oninput=()=>{clearTimeout(hqt);hqt=setTimeout(async()=>{const q=$('hq').value.trim();if(!q)return $('hlist').replaceChildren();try{const r=await H.search(settings.home,q);if($('hq').value.trim()!==q)return;hfound=r.files;$('hlist').innerHTML=hfound.map((f,i)=>`<div class="item"><small>${esc(fmt(f.at,{day:'numeric',month:'short',year:'numeric'}))}, ${esc(f.folder)}</small><p><b>${esc(f.name)}</b></p>${f.about||f.near?`<p>${esc((f.about||f.near).slice(0,200))}</p>`:''}<button class="link" data-h="${i}">Άνοιγμα</button></div>`).join('')||'<p class="none">Δεν βρέθηκε.</p>'}catch{hm('Ο υπολογιστής δεν απαντά τώρα.')}},350)};
$('hlist').onclick=async e=>{const b=e.target.closest('[data-h]');if(!b)return;b.disabled=true;b.textContent='Φέρνω…';try{const u=await H.open(settings.home,hfound[+b.dataset.h]);if(u){const i=$('big').querySelector('img');i.onload=()=>URL.revokeObjectURL(u);i.src=u;$('big').showModal()}b.textContent='Άνοιγμα'}catch{b.textContent='Δεν ήρθε, δοκίμασε ξανά'}b.disabled=false};
setInterval(()=>{if(!document.hidden&&!editing)syncHome()},18e4);addEventListener('online',syncSoon);document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncSoon()});

/* ---------- ο βοηθός ---------- */
if(M.web){
  const h=t=>$('hmsg').textContent=t;
  $('hin').onclick=()=>{h('Διάλεξε το αρχείο που κατέβασες από το Andreas Online.');$('hfile').click()};
  $('hfile').onchange=async()=>{const f=$('hfile').files[0];$('hfile').value='';if(!f)return;h('Διαβάζω…');let o,blob;try{({json:o,blob}=await M.helperRead(f))}catch{}
    if(o?.mnimi!=='helper'||!Array.isArray(o.entries))return h('Αυτό δεν είναι το αρχείο από το Andreas Online.');
    try{const r=await M.helperIn(o.entries,blob,(a,b)=>h(`Φέρνω… ${a} από ${b}`));if(P?.people&&o.contacts?.length)await saveSettings({contacts:P.people(settings.contacts,o.contacts)});all=(await M.list()).entries;sort();render();renderPeople();h(`Έτοιμο. Νέα: ${r.added}, ενημερώθηκαν: ${r.updated}.${r.missed?` ${r.missed} εικόνες ή αρχεία δεν ήρθαν.`:''} Σβήσε τώρα το αρχείο από τα «Αρχεία», γιατί δεν έχει κωδικό.`)}catch(x){h('Δεν ολοκληρώθηκε. '+errText(x))}};
  $('hout').onclick=async()=>{const l=all.filter(e=>!e.src&&(e.text||e.photos?.length)&&(!settings.helperSent||e.mod>settings.helperSent));if(!l.length)return h('Δεν έχεις γράψει κάτι νέο εδώ.');
    const top=l.reduce((a,e)=>e.mod>a?e.mod:a,'');
    try{if(await M.helperOut({mnimi:'app',entries:l.map(({id,text,folder,at,created,remind,repeat,done,photos})=>({id,text,folder,at,created,remind,repeat,done,...(photos?.length&&{photos:photos.map(id=>({id}))})}))})){await saveSettings({helperSent:top});h(`Δόθηκαν ${l.length}. Άνοιξε το Andreas Online με ίντερνετ, πάτα «Upload» και διάλεξε το αρχείο.`)}}catch(x){h(errText(x))}};
}

/* ---------- κλείδωμα ---------- */
const gate=t=>$('gatemsg').textContent=t;
function form(id){for(const f of ['newform','inform','recform','codebox'])$(f).hidden=f!==id;gate('');$(id).querySelector('input').focus()}
async function enter(){
  const {entries,bad}=await M.list();all=entries;sort();settings=await M.settings();isOpen=true;
  const d=await M.draft();await M.sweep();
  $('gate').hidden=true;$('app').hidden=false;render();spin();tick();renderPeople();renderHome();syncSoon();
  if(d.text!==undefined){
    fill(d);stash=d.stash||null;
    const e=d.editing&&all.find(x=>x.id===d.editing.id);
    if(e){editing=e;photos=(e.photos||[]).map(id=>({id}));thumbs()}
    mode();
  }
  msg(bad?`${bad} καταγραφές δεν διαβάζονται, ίσως χάλασαν τα αρχεία τους. Δεν τις πείραξα. Έλεγξε το τελευταίο σου αντίγραφο.`:'',!!bad);
  if(!M.web){$('startup').checked=await M.startup();$('text').focus()}touch();
}
async function lockNow(){
  if(!isOpen)return;isOpen=false;clearTimeout(kt);
  await M.draft(draft()).catch(()=>{});await M.lock();location.reload(); // καθαρίζει και τη μνήμη του παραθύρου
}
let idle;const touch=()=>{clearTimeout(idle);idle=setTimeout(lockNow,10*60e3)};
for(const n of ['keydown','pointerdown','wheel'])addEventListener(n,touch,{passive:true});
M.onLock(lockNow);$('lock').onclick=lockNow;
const wait=async(f,t,fn)=>{const b=f.querySelector('.main');b.disabled=true;gate(t);$('gate').className='busy';try{await fn()}catch(x){gate(errText(x))}b.disabled=false;$('gate').className=''};
$('newform').onsubmit=e=>{e.preventDefault();if($('n1').value!==$('n2').value)return gate('Οι δύο κωδικοί δεν είναι ίδιοι.');wait(e.target,'Φτιάχνω το κλειδωμένο αρχείο σου…',async()=>{const c=await M.create($('n1').value);$('n1').value=$('n2').value='';form('codebox');$('code').textContent=c})};
$('wrote').onchange=()=>$('enter').disabled=!$('wrote').checked;
$('enter').onclick=()=>{$('code').textContent='';enter().catch(x=>gate(errText(x)))};
$('inform').onsubmit=e=>{e.preventDefault();wait(e.target,'Ξεκλειδώνω…',async()=>{if(await M.unlock($('pw').value)){$('pw').value='';await enter()}else{gate('Λάθος κωδικός.');$('pw').select()}})};
$('forgot').onclick=()=>form('recform');$('back').onclick=()=>form('inform');
$('recform').onsubmit=e=>{e.preventDefault();wait(e.target,'Ελέγχω…',async()=>{if(await M.recover($('rc').value,$('r1').value)){$('rc').value=$('r1').value='';await enter()}else gate('Ο κωδικός ανάκτησης δεν ταιριάζει.')})};
$('restore').onclick=()=>$('restfile').click();
$('restfile').onchange=async()=>{const f=$('restfile').files[0];if(!f)return;gate('Διαβάζω το αντίγραφο…');try{const r=await M.restore(await f.arrayBuffer());if(r)form('inform'),gate('Το αντίγραφο μπήκε. Γράψε τον κωδικό του.');else gate('Αυτό το αρχείο δεν είναι αντίγραφο της εφαρμογής.')}catch(x){gate(errText(x))}$('restfile').value=''};
$('mergeform').onsubmit=async e=>{e.preventDefault();const m=t=>$('mergemsg').textContent=t,f=$('mf').files[0];if(!f)return m('Διάλεξε πρώτα το αντίγραφο.');m('Ενώνω…');try{const r=await M.merge(await f.arrayBuffer(),$('mp').value);if(r.error)return m(r.error==='password'?'Ο κωδικός αυτού του αντιγράφου είναι λάθος.':'Αυτό το αρχείο δεν είναι αντίγραφο της εφαρμογής.');e.target.reset();all=(await M.list()).entries;sort();settings=await M.settings();render();m(`Έτοιμο. Νέες: ${r.added}, ενημερώθηκαν: ${r.updated}, διαγράφηκαν: ${r.removed}.${r.bad?` Δεν διαβάστηκαν: ${r.bad}.`:''}`)}catch(x){m('Η ένωση δεν ολοκληρώθηκε. '+errText(x))}};
$('pwform').onsubmit=async e=>{e.preventDefault();$('setmsg').textContent='Αλλάζω…';try{const ok=await M.change($('c1').value,$('c2').value);$('setmsg').textContent=ok?'Ο κωδικός άλλαξε. Ο κωδικός ανάκτησης μένει ο ίδιος. Τα παλιά αντίγραφα ανοίγουν με τον παλιό κωδικό.':'Ο τωρινός κωδικός είναι λάθος.';if(ok)e.target.reset()}catch(x){$('setmsg').textContent=errText(x)}};
if(!M.web)$('startup').onchange=async()=>{$('startup').checked=await M.startup($('startup').checked)};

setInterval(()=>{if(isOpen)renderNow()},30000);
for(const e of document.querySelectorAll(M.web?'.win':'.ios'))e.remove();
if(M.install)$('install').hidden=false;
else M.status().then(s=>form(s.exists?'inform':'newform')).catch(()=>gate('Ο αποθηκευτικός χώρος της συσκευής δεν ανοίγει. Κλείσε την εφαρμογή και άνοιξέ την ξανά.'));
}
