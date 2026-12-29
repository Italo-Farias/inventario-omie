const names=['Contador A','Contador B','Conferente','Administrador']
const reject=(ok,msg='Operação não permitida.')=>{if(!ok)throw new Error(msg)}
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('')
const response=data=>Response.json(data,{headers:{'Cache-Control':'no-store'}})
const clean=s=>String(s??'').trim()
const productName=clean
const stamp=()=>Date.now()
function effective(exp){
 if(!exp)return ''
 if(exp.length===10)return exp
 return new Date(Date.UTC(+exp.slice(0,4),+exp.slice(5),0)).toISOString().slice(0,10)
}
function normalize(lines){
 reject(Array.isArray(lines)&&lines.length&&lines.length<=150)
 const m=new Map()
 for(const l of lines){
  const lot=clean(l.lot).toUpperCase(),exp=clean(l.exp),q=l.q
  reject(lot.length<=70&&(!exp||(/^20\d\d-(0[1-9]|1[0-2])(-([012]\d|3[01]))?$/.test(exp)&&new Date(effective(exp)+'T00:00:00Z').toJSON()?.slice(0,10)===effective(exp))),'Confira lote e validade.')
  reject(Number.isSafeInteger(q)&&q>=0&&q<=99999999&&(q>0||lines.length===1&&!lot&&!exp),'Informe unidades inteiras. Para zero, deixe lote e validade vazios.')
  let k=JSON.stringify([lot,exp]);m.set(k,{lot,exp,q:q+(m.get(k)?.q||0)})
 }
 return [...m.keys()].sort().map(k=>m.get(k))
}
function result(a){
 if(!a[0]||!a[1])return null
 if(a[0]===a[1])return a[0]
 if(a[2]===a[0]||a[2]===a[1])return a[2]
 return a[3]||null
}
const need=(i,a)=>!a[i]&&(i<2||a[0]&&a[1]&&!result(a)&&(i===2||!!a[2]))
let initialized
async function api(req,env){
 const db=env.DB,b=await req.json(),op=b.op
 const sql=(q,...p)=>db.prepare(q).bind(...p),one=(...x)=>sql(...x).first(),run=(...x)=>sql(...x).run(),all=async(...x)=>(await sql(...x).all()).results
 if(initialized!==db){
 await db.batch([
 'CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,pin TEXT UNIQUE,tries INTEGER DEFAULT 0,until INTEGER DEFAULT 0,session TEXT,expires INTEGER)',
 'CREATE TABLE IF NOT EXISTS rounds(id TEXT PRIMARY KEY,family TEXT,started INTEGER,active INTEGER UNIQUE,closed INTEGER,catalog TEXT,source TEXT)',
 'CREATE TABLE IF NOT EXISTS recounts(r TEXT,sku TEXT,revision INTEGER,archive TEXT UNIQUE,at INTEGER,operator INTEGER,reason TEXT,PRIMARY KEY(r,sku,revision))',
 'CREATE TABLE IF NOT EXISTS counts(r TEXT,sku TEXT,u INTEGER,lines TEXT,at INTEGER,PRIMARY KEY(r,sku,u))',
 ].map(q=>db.prepare(q)));initialized=db}
 if(op==='setup'){
 reject(env.SETUP_HASH&&await hash(b.key)===env.SETUP_HASH&&!await one('SELECT id FROM users LIMIT 1'),'Código inválido ou equipe já cadastrada.')
 const pins=new Set()
 while(pins.size<4)pins.add(String(crypto.getRandomValues(new Uint32Array(1))[0]%10000).padStart(4,'0'))
 await db.batch(await Promise.all([...pins].map(async(p,i)=>sql('INSERT INTO users(id,pin) VALUES(?,?)',i,await hash(env.SETUP_HASH+p)))))
 return response({pins:[...pins]})
 }
 if(op==='login'){
 reject(Number.isInteger(b.i)&&names[b.i]&&/^\d{4}$/.test(b.pin))
 const u=await one('UPDATE users SET tries=CASE WHEN until<=? THEN 1 ELSE tries+1 END,until=CASE WHEN until<=? THEN ? ELSE until END WHERE id=? AND (tries<5 OR until<=?) RETURNING pin',stamp(),stamp(),stamp()+900000,b.i,stamp())
 reject(u,'Equipe não ativada ou limite atingido. Após 5 tentativas, aguarde 15 min.')
 reject(await hash(env.SETUP_HASH+b.pin)===u.pin,'PIN incorreto.')
 const token=crypto.randomUUID()
 await run('UPDATE users SET tries=0,until=0,session=?,expires=? WHERE id=?',await hash(token),stamp()+43200000,b.i)
 return response({token})
 }
 const session=await hash(req.headers.get('Authorization')||'')
 const u=await one('SELECT id FROM users WHERE session=? AND expires>?',session,stamp())
 if(!u)return response({expired:true})
 const i=u.id,admin=i===3
 if(op==='logout'){await run('UPDATE users SET session=NULL WHERE session=?',session);return response({})}
 if(admin&&op==='open'){
 const seen=new Set(),family=clean(b.family).toUpperCase()
 reject(family&&family.length<100&&b.items?.length&&b.items.length<=1500,'Confira a família e a lista de produtos.')
 let source='Planilha'
 if(b.spot){
 const {period,skus}=b.spot
 reject(/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(period)&&new Date(period+'T00:00:00Z').toJSON()?.slice(0,10)===period,'Informe uma data válida.')
 reject(Array.isArray(skus)&&skus.length&&new Set(skus).size===skus.length,'Selecione uma amostra válida.')
 const selected=new Set(skus)
 b.items=b.items.filter(p=>selected.has(p.sku))
 reject(b.items.length===selected.size,'A seleção mudou. Consulte novamente.')
 source='Pontual · '+period+' · '+(source==='Omie'?'Omie':'CSV')
 }
 const items=b.items.map(p=>{
 let sku=clean(p.sku),name=productName(p.name),ean=clean(p.ean),stock=p.stock
 reject(sku&&name&&!seen.has(sku)&&Number.isFinite(stock)&&sku.length<=80&&name.length<=250&&ean.length<=50,'Código duplicado, descrição vazia ou saldo inválido: '+sku)
 seen.add(sku);return {sku,name,ean,stock}
 })
 const data=JSON.stringify(items)
 reject(new TextEncoder().encode(data).length<900000,'Divida em grupos menores.')
 reject((await run('INSERT OR IGNORE INTO rounds VALUES(?,?,?,1,NULL,?,?)',crypto.randomUUID(),family,stamp(),data,source)).meta.changes,'Já existe uma família em andamento.')
 }
 const history=admin?await all('SELECT id,family,source,started,closed,json_array_length(catalog) AS size FROM rounds WHERE closed IS NOT NULL ORDER BY started DESC'):undefined
 const r=admin&&b.history?await one('SELECT * FROM rounds WHERE id=? AND closed IS NOT NULL',b.history):await one('SELECT * FROM rounds WHERE active=1')
 const base={i,history}
 if(!r&&op==='state')return response(base)
 reject(r&&(!b.r||r.id===b.r),'A família mudou. Atualize a página.')
 const catalog=JSON.parse(r.catalog).map(p=>({...p,name:productName(p.name)}))
 if(op==='recount'){
 reject(admin&&r.active===1&&r.id===b.r&&catalog.some(p=>p.sku===b.sku))
 const reason=clean(b.reason),archive=crypto.randomUUID()
 reject(reason.length>=3&&reason.length<=200&&Number.isSafeInteger(b.version),'Informe o motivo da recontagem.')
 const [audit]=await db.batch([
 sql(`INSERT INTO recounts SELECT id,?,?,?,?,?,? FROM rounds WHERE id=? AND active=1
 AND (SELECT count(*) FROM counts WHERE r=? AND sku=? AND u IN(0,1))=2
 AND (SELECT count(*) FROM recounts WHERE r=? AND sku=?)=?
`,
 b.sku,b.version+1,archive,stamp(),i,reason,r.id,r.id,b.sku,r.id,b.sku,b.version),
 sql('UPDATE counts SET r=? WHERE r=? AND sku=? AND EXISTS(SELECT 1 FROM recounts WHERE archive=?)',archive,r.id,b.sku,archive)
 ])
 reject(audit.meta.changes,'Item alterado ou já reaberto. Atualize a lista.')
 }
 const audits=await all('SELECT * FROM recounts WHERE r=? ORDER BY revision',r.id)
 const build=async()=>{
 const rows=await all('SELECT * FROM counts WHERE r=?',r.id),by=new Map()
 for(let row of rows){if(!by.has(row.sku))by.set(row.sku,Array(4).fill(null));by.get(row.sku)[row.u]=row}
 return catalog.map(p=>{let raw=by.get(p.sku)||Array(4).fill(null),a=raw.map(v=>v?.lines),ok=result(a),review=!!need(3,a)
 return {...p,raw,a,ok,review,pending:!!need(i,a)}})}
 if(op==='save'){
 reject(!r.closed&&r.id===b.r&&catalog.some(p=>p.sku===b.sku))
 const a=Array(4).fill(null)
 for(let row of await all('SELECT * FROM counts WHERE r=? AND sku=?',r.id,b.sku))a[row.u]=row.lines
 reject(need(i,a),'Contagem já enviada ou tarefa indisponível.')
 reject((await run('INSERT OR IGNORE INTO counts SELECT id,?,?,?,? FROM rounds WHERE id=? AND active=1 AND (SELECT COUNT(*) FROM recounts WHERE r=? AND sku=?)=?',b.sku,i,JSON.stringify(normalize(b.lines)),stamp(),r.id,r.id,b.sku,b.version??0)).meta.changes,'Contagem alterada. Atualize a lista antes de contar novamente.')
 }
 const list=await build()
 if(op==='close'){
 reject(admin&&r.id===b.r&&r.active&&list.every(p=>p.ok),'Existem contagens pendentes.')
 reject((await run('UPDATE rounds SET active=NULL,closed=? WHERE id=? AND active=1 AND (SELECT COUNT(*) FROM recounts WHERE r=?)=?',stamp(),r.id,r.id,audits.length)).meta.changes,'A contagem mudou. Atualize a tela.')
 return response({})
 }
 const archived=admin&&audits.length?await all('SELECT counts.* FROM counts JOIN recounts ON counts.r=recounts.archive WHERE recounts.r=?',r.id):[]
 const items=list.filter(p=>admin||i<2||p.pending||p.a[i]).map(p=>{
 const {sku,name,ean,stock,ok,a,pending,review,raw}=p
 const past=audits.filter(x=>x.sku===sku)
 const item={sku,name,ean,pending,version:past.length,mine:a[i]?JSON.parse(a[i]):null}
 if(admin)Object.assign(item,{previous:ok?past.map(x=>({at:x.at,reason:x.reason,rows:archived.filter(c=>c.r===x.archive)})):undefined,progress:a.map(Boolean),review,stock:ok?stock:null,final:ok?JSON.parse(ok):null,records:ok?raw:undefined})
 return item})
 return response({...base,r:r.id,family:r.family,started:r.started,closed:r.closed,source:r.source,items})
}
let corrected=false
export default {async fetch(req,env){
 if(req.method==='GET')return new Response(PAGE,{headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'"}})
 if(req.method!=='POST'||req.headers.get('content-type')!=='application/json')return new Response('',{status:400})
 try{return await api(req,env)}catch(e){return response({error:/D1_|SQL|fetch|JSON|undefined|not a function|Cannot/i.test(e.message)?'Não foi possível concluir. Verifique a conexão e atualize.':e.message})}
}}
const PAGE=String.raw`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Inventário • Inventário</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#142f34;background:#f2f6f4;font:16px/1.5 system-ui,sans-serif}header,footer,.row,.brand{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}header{padding:18px max(5%,calc((100% - 970px)/2));background:#073834;color:white}.brand{font-size:21px;letter-spacing:-.6px;justify-content:flex-start}main{width:min(94%,970px);margin:32px auto 90px}section,dialog{border:1px solid #d7e2df;background:white;padding:clamp(18px,4vw,34px);border-radius:20px;margin-bottom:18px}dialog{margin:auto;width:min(94%,490px);max-height:92dvh;color:inherit}dialog::backdrop{background:#092c30a8}h1,h2,h3,p{margin:0 0 12px}h1{font-size:clamp(25px,5vw,34px);letter-spacing:-1px;line-height:1.18}h2{font-size:22px}small,.muted{font-size:14px;color:#516866}button,input,select,textarea{font:inherit;padding:12px 14px;border:1px solid #bdceca;border-radius:11px;background:white;color:inherit;min-width:0}button{background:#006b55;font-weight:650;color:white;cursor:pointer;border:none}button:hover{filter:brightness(.94)}button:disabled{opacity:.55}.alt{background:#e4f2eb;color:#075444}input,select,textarea{display:block;width:100%;margin:6px 0 15px}label{display:block;font-size:15px;font-weight:600}input,textarea,select{font-size:16px;font-weight:400}input[type=checkbox]{width:20px;display:inline;margin:0 6px 0 0;height:20px;vertical-align:middle;accent-color:green}summary{cursor:pointer;padding:12px 0;font-weight:600}details{margin-top:12px;border-top:1px solid #d9e3df}#toast{position:fixed;bottom:12px;left:5%;width:90%;background:#8b311a;color:white;padding:14px;border-radius:10px;z-index:5}#toast:empty{display:none}.login{max-width:450px;margin:7vh auto}.over{font-size:12px;letter-spacing:2px;color:#00654f;font-weight:800;text-transform:uppercase;margin-bottom:9px}.wide{width:100%;margin-top:10px}.pin{letter-spacing:12px;text-align:center;font-size:24px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(138px,1fr));gap:10px;margin:18px 0}.metric,.lot{background:#f1f6f4;border-radius:12px;padding:14px;margin:10px 0}.item{border-top:1px solid #dae5e0;padding:16px 0;overflow-wrap:anywhere}.item>div{flex:1;min-width:150px}.tag{font-size:14px;font-weight:650;color:#196449}.warn{color:#ac4a10}progress{width:100%;accent-color:#00835d}video{width:100%}#err{color:#a43306}code{overflow-wrap:anywhere}.grow{flex:1}button:focus-visible,input:focus,textarea:focus{outline:3px solid #5bc9a7} @media(max-width:520px){main{margin-top:16px}header{padding:13px}.login{margin:4vh auto}.row{gap:8px}.brand{font-size:18px}.grid{grid-template-columns:1fr 1fr}button{padding:12px}.item>div{min-width:140px}}
.famList{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(250px,100%),1fr));gap:9px}
.famGroup{margin:22px 0}.famGroup h3{font-size:17px}.famGroup small{margin-left:4px;background:#edf3f1;padding:2px 8px;border-radius:10px}
.famCard{display:flex;align-items:center;gap:4px;border:1px solid #dae5e0;border-radius:13px;background:#fff;overflow:hidden}
.famCard[hidden],.famGroup[hidden]{display:none}
.inspect{color:#143b38;text-align:left;background:#fff;flex:1;overflow-wrap:anywhere;padding:12px}
.inspect b{display:block;margin-bottom:5px;font-size:15px}.again,.again.alt{font-size:13px;padding:11px 8px;color:#49635e;background:transparent;text-decoration:underline;margin-right:4px}
.inspect:hover,.again:hover{background:#eff6f3}
.badge{display:inline-block;font-size:13px;line-height:1.35;font-weight:650;padding:4px 9px;border-radius:8px}
.finished{color:#08603d;background:#dbf4e5}.review{color:#834510;background:#fff0d8}
.waiting{background:#eff4f3;padding:8px 12px;border-radius:8px;font-size:14px}
.famTop h1{margin:0}.famTop{margin-bottom:10px}.famTop button{font-size:14px}
.famHistory b{display:block;margin-bottom:4px}.famHistory small{display:block;margin-top:5px}
@media(max-width:520px){.famCard .inspect{padding:10px 8px}.famCard .again{padding:10px 5px}.badge{font-size:12px}.famList{grid-template-columns:1fr}.famHistory .row{gap:6px}}
.counted{background:#e4eff7;color:#245273}.statusNote{display:block;font-size:12px;font-weight:550;margin-top:5px}
[hidden]{display:none!important}
.summary,#picker,.hold{border-radius:14px;padding:20px;margin:20px 0 26px;background:#f1f6f5}
.summary{background:#0a433e;color:#ecfff7}.summary strong{font-size:26px;letter-spacing:-1px;margin-right:4px}
.summary progress{appearance:none;height:8px;margin:12px 0 16px;display:block}.summary progress::-webkit-progress-bar{background:#37625e;border-radius:8px}.summary progress::-webkit-progress-value{background:#7ee4b2;border-radius:8px}
.legend{display:flex;gap:10px 24px;flex-wrap:wrap;font-size:14px}.legend span:before{content:"";display:inline-block;width:8px;height:8px;border-radius:100%;background:#7ee4b2;margin-right:7px}.legend span:nth-child(2):before{background:#ffbd79}.legend span:last-child:before{background:#c4dcfa}
.hold{background:#fff6e6;color:#754519}.hold p,#chosen{font-size:14px;margin:6px 0}.hold h3,#completed h3{display:none}.hold button{background:#fff;color:#754519;border:1px solid #ead8bc}.hold .famGroup{margin:12px 0 0}
#findFamily{max-width:290px;margin:0}#annual h2{margin:0}#annual{margin-top:22px}
#choices{max-height:34vh;overflow:auto;margin:12px 0}#choices label{padding:10px;border-bottom:1px solid #dee7e5;font-weight:500;overflow-wrap:anywhere}#choices label:has(:checked){background:#ecf8f0}#size{width:78px;margin:0}#scope .row{justify-content:flex-start}#check{scroll-margin-top:15px}#check:empty{display:none}#check:not(:empty){padding:18px 0;border-block:1px solid #dae5e0}
.famHistory{padding-block:12px}.famHistory details{margin:0;border:none}#check label{margin:10px 0}
@media(max-width:540px){.famTop button,#findFamily,#picker button{width:100%;max-width:none}.summary,#picker,.hold{padding:15px}.legend{display:grid;gap:4px}#scope .row button{font-size:14px}.famTop h1{font-size:28px}}
</style>
<header><div class="brand"><svg width="35" height="38" viewBox="0 0 36 38" stroke="#98efbd" stroke-width="2.5" fill="none" stroke-linejoin="round"><path d="M2 10 18 2 34 10 34 28 18 36 2 28Z M2 10 18 18 34 10 M18 18V36 M10 6 26 14V22"/></svg><span><b>Inventário</b> por lote</span></div><div id="user"></div></header><main></main><dialog></dialog><div id="toast" role="alert"></div>
<script>
const $=q=>document.querySelector(q),main=$('main'),modal=$('dialog'),names=['Contador A','Contador B','Conferente','Administrador'],roles=['1ª contagem','2ª contagem','Desempate','Administração'],date=n=>new Date(n).toLocaleString('pt-BR',{timeZone:'America/Recife'}),esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),sum=a=>a.reduce((t,l)=>t+l.q,0)
let state,token=sessionStorage.token,historyId='',filter='',query='',stream,timer,busy=false,preview,loaded
function msg(s){clearTimeout(timer);let el=modal.open?$('#err'):$('#toast');el.textContent=s;timer=setTimeout(()=>el.textContent='',7000)}
async function api(op,params={}){
 let res=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json',Authorization:token||''},body:JSON.stringify({op,...params})})
 if(!res.ok)throw Error('Falha de conexão. Confira o acesso e tente novamente.')
 let a=await res.json()
 if(a.expired){exit();throw Error('Sessão encerrada. Entre novamente.')}
 if(a.error)throw Object.assign(Error(a.error),{itemBlocked:a.itemBlocked,retryAt:a.retryAt,reason:a.reason,serverTime:a.serverTime})
 return a
}
function exit(){sessionStorage.clear();state=token=preview=null;historyId=query=filter='';modal.close();login()}
function login(){
 $('#user').innerHTML='';main.innerHTML='<section class="login"><div class="over">Conferência de estoque</div><h1>Entrar no estoque</h1><p class="muted">Use seu PIN individual para acessar suas tarefas.</p><form><label>Participante<select id="person">'+names.map((n,i)=>'<option value="'+i+'">'+n+' · '+roles[i]+'</option>').join('')+'</select></label><label>PIN de 4 dígitos<input class="pin" type="password" autocomplete="off" required inputmode="numeric" maxlength="4" pattern="[0-9]{4}" placeholder="••••" id="pin"></label><button class="wide">Entrar</button></form></section>'
 $('form').onsubmit=e=>{e.preventDefault();act(async()=>{let a=await api('login',{i:+$('#person').value,pin:$('#pin').value});token=sessionStorage.token=a.token;await refresh()})}

}
async function act(fn){if(busy)return;busy=true;try{await fn()}catch(e){msg(e.message)}finally{busy=false}}
async function refresh(){let s=await api('state',{history:historyId});if(!modal.open)render(s)}
function download(rows,file){
 let csv=rows.map(row=>row.map(v=>{let t=String(v??'');return '"'+(typeof v==='string'&&/^[=+@\-]/.test(t)?"'":'')+t.replaceAll('"','""')+'"'}).join(';')).join('\r\n')
 let a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));a.download=file+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)
}

function parse(text){
 let lines=text.trim().split(/\r?\n/).filter(x=>x.trim()),sep=lines[0]?.includes('\t')?'\t':';'
 if(/^\s*["']?(c[oó]digo|sku)["']?\s*$/i.test(lines[0]?.split(sep)[0]))lines.shift()
 return lines.map((line,i)=>{
 let cells=[''],quote=false
 for(let j=0;j<line.length;j++){let c=line[j];if(c==='"'){if(quote&&line[j+1]==='"'){cells[cells.length-1]+='"';j++}else quote=!quote}else if(!quote&&c===sep)cells.push('');else cells[cells.length-1]+=c}
 const [sku,name,ean,qty]=cells.map(x=>x.trim())
 if(cells.length!==4||!name||!sku||!/^[-]?\d+([,.]\d+)?$/.test(qty)||quote)throw Error('Revise o produto '+(i+1)+'. Use 4 colunas e saldo sem separador de milhar.')
 return {sku,name,ean,stock:Number(qty.replace(',','.'))}
 })
}
const spot=h=>h?.source?.startsWith('Pontual · ')
function draw(values,n){
 const a=[...values]
 for(let i=0;i<n;i++){
 const j=i+Math.floor(crypto.getRandomValues(new Uint32Array(1))[0]/4294967296*(a.length-i))
 ;[a[i],a[j]]=[a[j],a[i]]
 }
 return a.slice(0,n)
}
function choose(items){
 const selected=new Set(items.map(p=>p.sku))
 const box=$('#scope')
 box.innerHTML='<label>Referência da conferência<input type="date" id="period" value="'+new Date(Date.now()-10800000).toISOString().slice(0,10)+'"></label><div class="row"><input type="number" id="size" min="1" max="'+items.length+'" value="'+Math.min(5,items.length)+'" aria-label="Produtos a sortear"><button id="sample">Sortear produtos</button><button id="allItems" class="alt">Todos</button><button id="clearItems" class="alt">Limpar</button></div><input type="search" id="lookup" placeholder="Buscar por produto, código ou EAN"><b id="sizeText" aria-live="polite"></b><div id="choices"></div><p class="muted">Amostra sem repetição sobre a família inteira. A busca só filtra a visualização. A conferência gera um relatório separado, sem ajustes automáticos.</p>'
 function update(){
 $('#sizeText').textContent=selected.size+' de '+items.length+' selecionados'
 $('#open').disabled=!selected.size
 }
 function show(){
 const term=norm($('#lookup').value.trim())
 $('#choices').innerHTML=items.map((p,i)=>norm([p.sku,p.name,p.ean].join(' ')).includes(term)?'<label><input type="checkbox" data-idx="'+i+'" '+(selected.has(p.sku)?'checked':'')+'>'+esc(p.sku)+' · '+esc(p.name)+'</label>':'').join('')||'Nenhum produto encontrado.'
 update()
 }
 $('#choices').onchange=e=>{const sku=items[e.target.dataset.idx].sku;selected[e.target.checked?'add':'delete'](sku);update()}
 $('#lookup').oninput=show
 function set(rows){selected.clear();rows.forEach(p=>selected.add(p.sku));$('#lookup').value='';show();$('#choices').scrollTop=0}
 $('#sample').onclick=()=>{const n=+$('#size').value;if(!Number.isInteger(n)||n<1||n>items.length)return msg('Escolha entre 1 e '+items.length+' produtos.');set(draw(items,n));$('#choices').querySelector(':checked').scrollIntoView({block:'nearest'})}
 $('#allItems').onclick=()=>set(items)
 $('#clearItems').onclick=()=>set([])
 show()
 return ()=>({period:$('#period').value,skus:[...selected]})
}

function prepare(items,source,fetched=Date.now(),reused=false,partial=false){
 const family=$('#family').value.trim()
 if(!family||!items.length||new Set(items.map(p=>p.sku)).size!==items.length)throw Error('Informe a família e confira códigos repetidos ou vazios.')
 preview={items:source==='Omie'?undefined:items,family,source,fetched};loaded=fetched
 $('#check').innerHTML=(source==='Omie'?'<p class="metric tag">'+(reused?'Última consulta':'Importado do Omie')+' · '+date(fetched)+'</p><p class="muted">Se houve movimentação desde essa consulta, atualize a posição antes de abrir.</p>':'')+'<h3>'+esc(family)+' · '+items.length+' produtos</h3><div style="max-height:190px;overflow:auto">'+items.map(p=>'<div>'+esc(p.sku)+' · '+esc(p.name)+' · '+p.stock+' un.</div>').join('')+'</div><p><label><input type="checkbox" id="pause">Pausei a integração de pedidos, verifiquei os pedidos e suspendi movimentações desta família.</label></p><button id="open" class="wide">Abrir contagem</button>'
 const container=$('#check h3').nextElementSibling
 if(partial){container.removeAttribute('style');container.id='scope'}
 const getScope=partial?choose(items):null
 $('#check').scrollIntoView({block:'start'})
 $('#open').onclick=()=>act(async()=>{if(!$('#pause').checked||(source!=='Omie'&&Date.now()-loaded>900000))throw Error('Confirme a pausa e use uma prévia de até 15 minutos.');if($('#received')&&!$('#received').checked)throw Error('Confirme o recebimento e a separação.');if(getScope)preview.spot=getScope();render(await api('open',preview));window.scrollTo(0,0);preview=null})
}
function badge(h){return '<small>'+esc(h.source)+' · '+h.size+' produtos</small>'}
function home(){
 main.innerHTML='<section><div class="over">Novo inventário</div><h1>Conferir estoque</h1><p>Use uma posição atual do Omie com os saldos de uma família. Pause as movimentações antes de começar.</p><label>Família<input id="family" maxlength="99" placeholder="Ex.: Acessórios"></label><label>Escopo<select id="mode"><option value="full">Família completa</option><option value="part">Conferência pontual · escolher ou sortear</option></select></label><label>Importar posição CSV<input id="file" type="file" accept=".csv,.txt"></label><label>Ou cole as quatro colunas<textarea id="csv" rows="4" placeholder="Código;Descrição;EAN;Saldo físico"></textarea></label><div class="row"><button id="read">Conferir lista</button><button class="alt" id="model">Baixar modelo CSV</button></div><div id="check"></div></section>'
 const reset=()=>{$('#check').innerHTML='';preview=null}
 for(const q of ['#csv','#family','#mode'])$(q).oninput=reset
 $('#file').onchange=async e=>{reset();if(e.target.files.length)$('#csv').value=await e.target.files[0].text()}
 $('#model').onclick=()=>download([['Código','Descrição','EAN','Saldo físico']],'Modelo')
 $('#read').onclick=()=>act(()=>prepare(parse($('#csv').value),'Planilha',Date.now(),false,$('#mode').value==='part'))
}
const expiry=${effective.toString()}
const brDate=exp=>expiry(exp).split('-').reverse().join('/')
function report(){
 const rows=[['Família','Código','Produto','EAN','Saldo físico Omie','Total contado','Diferença','Lote','Validade informada','Validade considerada','Qtd lote',...names.flatMap(n=>[n,'Hora '+n])]]
 for(let p of state.items){if(!p.final)continue;p.final.forEach((l,i)=>rows.push([state.family,p.sku,p.name,p.ean,i?'':p.stock,i?'':sum(p.final),i?'':sum(p.final)-p.stock,l.lot,l.exp,brDate(l.exp),l.q,...p.records.flatMap(r=>r?[description(JSON.parse(r.lines)),date(r.at)]:['',''])]))}
 download(rows,'Inventario_'+state.family+'_'+state.source+'_'+state.started)
}
const description=a=>a.map(l=>l.q+' un.'+(l.lot?' · '+l.lot:'')+(l.exp?' · '+brDate(l.exp)+(l.exp.length===7?' (fim do mês)':''):'')).join(' / ')
function render(s){
 if(state?.r!==s.r)query=filter=''
 state=s;let admin=s.i===3,items=s.items||[],done=items.filter(p=>admin?p.final:p.mine).length
 $('#user').innerHTML=names[s.i]+' &nbsp; <button class="alt" onclick="act(async()=>{await api(\'logout\');exit()})">Sair</button>'
 main.innerHTML=''
 if(!s.r){
 if(admin)home();else main.innerHTML='<section><h2>Aguardando abertura</h2>Quando Administrador abrir uma família, suas tarefas aparecerão aqui.</section>'
 }else{
 let pending=items.filter(p=>p.pending).length
 main.innerHTML='<section><div class="over">'+roles[s.i]+' · '+(s.closed?'Encerrada':'Em andamento')+'</div><h1>'+esc(s.family)+'</h1><p class="muted">'+date(s.started)+' · '+esc(s.source)+'</p><b>'+done+' de '+items.length+(admin?' validados':' enviados')+'</b><progress value="'+done+'" max="'+(items.length||1)+'"></progress>'+(admin?'<div class="grid">'+names.map((n,i)=>'<div class="metric">'+n+'<br><b>'+items.filter(p=>p.progress[i]).length+' enviados</b></div>').join('')+'</div><p>'+pending+' para sua revisão · '+items.filter(p=>p.final&&sum(p.final)!==p.stock).length+' diferenças na abertura</p><button id="export" class="alt">Exportar validados para Excel</button>':'<p>'+pending+' pendentes</p>')+'</section><section><div class="row"><h2>Produtos</h2><button class="alt" onclick="act(refresh)">Atualizar</button></div><div class="row"><input class="grow" id="search" placeholder="Nome, código ou EAN"><button onclick="scan()">Ler código</button></div><select id="filter"><option value="">Todos</option><option value="p">Minhas pendências</option>'+(admin?'<option value="d">Diferenças com Omie</option>':'')+'</select><div id="list"></div></section>'
 if(admin&&spot(s))main.firstElementChild.insertAdjacentHTML('beforeend','<p class="metric">Conferência pontual · Compare com a posição de abertura. Confira movimentações posteriores no Omie antes de corrigir o saldo. Esta conferência não envia ajustes.</p>')
 if(admin)$('#export').onclick=report
 $('#search').value=query;$('#filter').value=filter
 $('#search').oninput=e=>{query=e.target.value;listView()};$('#filter').onchange=e=>{filter=e.target.value;listView()};listView()
 if(admin&&!s.closed&&done===items.length){
 main.insertAdjacentHTML('beforeend','<section><h2>Conferir e encerrar</h2><p>Confira se houve movimentações desde a abertura. Após encerrar, consulte o histórico para revisar diferenças. Mantenha as retiradas pausadas até concluir.</p><label><input type="checkbox" id="verified">Conferi os resultados da contagem.</label><button class="wide" id="close">Encerrar família</button></section>')
 $('#close').onclick=()=>act(async()=>{if(!$('#verified').checked)throw Error('Confirme os saldos antes de encerrar.');await api('close',{r:s.r});await refresh();msg('Contagem encerrada. Revise as diferenças no histórico antes de retomar as movimentações.')})
 }
 }
 if(!admin)main.insertAdjacentHTML('beforeend','<section><details><summary>Guia da contagem</summary><p>Confira o nome da família e pesquise o produto. Em Minhas pendências, abra Contar e registre as unidades físicas, não o número de caixas.</p><p>Use uma linha para cada lote e validade. Exemplo: 8 do lote A e 4 do lote B = 12 unidades. Use + Outro lote. Se o produto não tiver lote ou validade, deixe o respectivo campo vazio.</p><p>Confirme 0 apenas se procurou e não encontrou. Confira tudo antes de enviar. Após o envio, o registro é definitivo. Em caso de erro ou rótulo ilegível, avise Administrador.</p><p>Não compartilhe valores nem movimente mercadorias. Conferente só recebe as divergências. Aguarde a liberação de Administrador.</p></details></section>')
 if(admin&&historyId)main.insertAdjacentHTML('afterbegin','<button style="margin-bottom:16px" class="alt" onclick="changeHistory()">← Voltar ao painel</button>')
 if(admin&&s.history.length)main.insertAdjacentHTML('beforeend','<section class="famHistory"><details><summary>Histórico de contagens ('+s.history.length+')</summary>'+(historyId?'<button onclick="changeHistory()">Voltar à operação</button>':'')+s.history.map((h,i)=>'<div class="item row"><div><b>'+esc(h.family)+'</b>'+badge(h)+'<small>Contagem encerrada em '+date(h.closed)+'</small></div><button class="alt" onclick="changeHistory('+i+')">Consultar</button></div>').join('')+'</details></section>')
}
function changeHistory(i){act(async()=>{historyId=state.history[i]?.id||'';await refresh();window.scrollTo(0,0)})}

const norm=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
function recount(j){
 const p=state.items[j],r=state.r
 modal.innerHTML='<h2>Recontar item</h2><p><b>'+esc(p.sku)+' · '+esc(p.name)+'</b></p><p>Contador A e Contador B vão contar de novo, às cegas. As contagens anteriores deste produto, inclusive desempates, ficam no histórico e deixam de valer.</p><label>Motivo<input maxlength="200" id="reason" value="Erro de digitação"></label><p id="err" role="alert"></p><div class="row"><button class="alt" onclick="modal.close()">Cancelar</button><button id="redo">Confirmar recontagem</button></div>'
 modal.showModal()
 $('#redo').onclick=()=>act(async()=>{
 const s=await api('recount',{r,sku:p.sku,version:p.version,reason:$('#reason').value})
 modal.close();filter='';render(s);msg('Item devolvido a Contador A e Contador B.')
 })
}
function listView(){
 $('#list').innerHTML=state.items.map((p,j)=>({p,j})).filter(({p})=>norm([p.name,p.sku,p.ean].join(' ')).includes(norm(query.trim()))&&(!filter||(filter==='p'?p.pending:p.final&&sum(p.final)!==p.stock))).sort((a,b)=>Number(b.p.pending)-Number(a.p.pending)).map(({p,j})=>{
 let status=p.mine?'Registrado · '+esc(description(p.mine)):'Aguardando contagens'
 if(p.final){let d=sum(p.final)-p.stock;status='<b class="'+(d?'warn':'tag')+'">Físico '+sum(p.final)+' · Omie na abertura '+p.stock+' · Dif. '+(d>0?'+':'')+d+'</b><details><summary>Conferências</summary>'+p.records.map((r,i)=>r?'<p>'+names[i]+': '+esc(description(JSON.parse(r.lines)))+'</p>':'').join('')+'</details>'}
 else if(p.progress&&p.progress[0]&&p.progress[1])status='Aguardando Conferente'
 if(p.previous?.length)status+='<details><summary>Contagens anteriores</summary>'+p.previous.map(x=>'<p>Reaberta por Administrador em '+date(x.at)+' · '+esc(x.reason)+'</p>'+x.rows.map(c=>'<p>'+names[c.u]+': '+esc(description(JSON.parse(c.lines)))+'</p>').join('')).join('')+'</details>'
 const redo=state.i===3&&!state.closed&&p.progress[0]&&p.progress[1]?'<button class="alt" onclick="recount('+j+')">Recontar item</button>':''
 return '<div class="item row"><div><small>'+esc(p.sku)+'</small><br><b>'+esc(p.name)+'</b>'+(p.version&&!p.final&&!p.mine?'<p class="warn">Recontagem</p>':'')+'<div class="muted">'+(p.pending?'':status)+'</div></div>'+(p.pending?'<button onclick="count('+j+')">'+(state.i===3?'Revisar':'Contar')+'</button>':'')+redo+'</div>'
 }).join('')||'<p>Nenhum produto nesta seleção.</p>'
}
function add(){
 $('#lots').insertAdjacentHTML('beforeend','<div class="lot"><label>Quantidade (unidades)<input class="q" type="number" inputmode="numeric" min="0" step="1" required></label><label>Lote · opcional<input class="code" maxlength="70"></label><label>Validade · mês e ano (opcional)<input type="month" placeholder="AAAA-MM" class="exp"></label><label>Dia, se impresso na embalagem<input type="number" min="1" max="31" step="1" inputmode="numeric" class="day" placeholder="Opcional"></label><p class="muted">Sem dia, vale o último dia do mês. Sem validade, deixe ambos vazios.</p><button class="alt" type="button" onclick="this.parentNode.remove();total()">Remover linha</button></div>');total()
}
function total(){ $('#total').textContent='Total: '+Array.from(document.querySelectorAll('.q')).reduce((a,v)=>a+Number(v.value),0)+' un.'}
function count(j){
 let p=state.items[j]
 modal.innerHTML='<div class="row"><b>'+esc(p.sku)+'</b><button class="alt" onclick="modal.close()">Voltar</button></div><h2>'+esc(p.name)+'</h2><form><div id="lots"></div><button class="alt" type="button" onclick="add()">+ Outro lote</button><h3 id="total"></h3><p id="err" role="alert"></p><p class="muted">Informe 0 se não encontrou o produto. Confira antes de enviar: a contagem será definitiva.</p><button class="wide">Confirmar contagem</button></form>'
 add();modal.showModal();$('.q').focus();$('dialog form').oninput=total
 $('dialog form').onsubmit=e=>{e.preventDefault();act(async()=>{
 let lines=Array.from(document.querySelectorAll('.lot')).map(l=>({q:+l.querySelector('.q').value,lot:l.querySelector('.code').value,exp:l.querySelector('.exp').value+(l.querySelector('.day').value?'-'+l.querySelector('.day').value.padStart(2,'0'):'')}))
 if(!lines.length)throw Error('Adicione uma linha.')
 if(!sum(lines)&&!confirm('Confirma que não encontrou o produto?'))return
 let s=await api('save',{r:state.r,sku:p.sku,version:p.version,lines});modal.close();query='';render(s)
 })}
}
modal.onclose=()=>{stream?.getTracks().forEach(t=>t.stop());stream=null}
async function scan(){
 if(!window.BarcodeDetector||!navigator.mediaDevices)return msg('Câmera de leitura incompatível. Digite o código no campo de busca.')
 modal.innerHTML='<button onclick="modal.close()">Voltar</button><video playsinline muted autoplay></video><p id="err">Aponte para o código de barras.</p>';modal.showModal()
 try{
 let detector=new BarcodeDetector(),v=$('video')
 let track=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}})
 if(!modal.open){track.getTracks().forEach(t=>t.stop());return}
 stream=v.srcObject=track;await v.play()
 while(modal.open&&stream===track){
 let [hit]=await detector.detect(v)
 if(hit){modal.close();query=hit.rawValue;filter='';$('#filter').value='';$('#search').value=query;listView();let matches=state.items.filter(p=>p.ean===query||p.sku===query);if(matches.length===1&&matches[0].pending)setTimeout(()=>count(state.items.indexOf(matches[0])),120);return}
 await new Promise(r=>setTimeout(r,250))
 }
 }catch{modal.close();msg('Câmera indisponível. Use a busca pelo código.')}
}
setInterval(()=>{if(token&&state&&!modal.open&&!document.hidden&&!historyId&&(state.r||state.i!==3)&&!document.querySelector('input:focus,select:focus,details[open]'))act(refresh)},20000)
if(token)act(refresh);else login()
</script></html>`
