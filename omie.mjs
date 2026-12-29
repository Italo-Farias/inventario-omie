// Leitura local. Nunca envia credenciais ao navegador ou ao Worker.
import {writeFile,readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {randomInt} from 'node:crypto'
const str=x=>String(x??'').trim()
const pause='.omie-pausa'
async function omie(path,call,param){
 const {OMIE_KEY:app_key,OMIE_SECRET:app_secret}=process.env
 if(!app_key||!app_secret)throw Error('Defina OMIE_KEY e OMIE_SECRET no ambiente local.')
 let until=0
 try{until=Number(await readFile(pause,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
 if(until>Date.now())throw Error('Em pausa até '+new Date(until).toLocaleString('pt-BR'))
 const res=await fetch('https://app.omie.com.br/api/v1/'+path+'/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({app_key,app_secret,call,param:[param]}),redirect:'error',signal:AbortSignal.timeout(30000)})
 const body=await res.json().catch(()=>null)
 if(res.status===429||/bloque|limit|redund|consumo/i.test(body?.faultstring||'')){
  await writeFile(pause,String(Date.now()+31*60000))
  throw Error('Limite do Omie. Aguarde 31 minutos. Não repita a chamada.')
 }
 if(!res.ok||!body||body.faultstring)throw Error('Falha em '+call+'. Confira credenciais, permissões e o registro no Omie.')
 return body
}
export async function snapshot(family,request=omie){
 const groups=new Map()
 for(let pagina=1;pagina<=100;pagina++){
  const p=await request('geral/produtos','ListarProdutos',{pagina,registros_por_pagina:100,apenas_importado_api:'N',filtrar_apenas_omiepdv:'N'})
  if(!Number.isInteger(+p.total_de_paginas)||+p.total_de_paginas<pagina||+p.total_de_paginas>100||!p.produto_servico_cadastro?.length)throw Error('Catálogo inválido ou acima de 100 páginas.')
  for(const x of p.produto_servico_cadastro){
   if(x.inativo==='S'||!(+x.codigo_familia>0))continue
   const key=str(x.codigo_familia)
   if(!groups.has(key))groups.set(key,{label:str(x.descricao_familia||x.nome_familia||x.familia),rows:[]})
   groups.get(key).rows.push([str(x.codigo),str(x.descricao),str(x.ean)])
  }
  if(pagina===+p.total_de_paginas)break
 }
 if(!groups.size)throw Error('Sem famílias ativas com código.')
 const keys=Array.from(groups.keys())
 if(family==='listar')return {list:keys.map(k=>[k,groups.get(k).label,groups.get(k).rows.length])}
 const key=family==='sortear'?keys[randomInt(keys.length)]:family
 const group=groups.get(key)
 if(!group)throw Error('Código da família ausente.')
 const rows=group.rows
 if(rows.length>1500||new Set(rows.map(x=>x[0])).size!==rows.length||rows.some(([c,n])=>!c||!n))throw Error('Família muito grande ou cadastro inválido.')
 const date=new Date().toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})
 for(let i=0;i<rows.length;i+=50){
  const part=rows.slice(i,i+50)
  const r=await request('estoque/consulta','ListarPosEstoque',{nPagina:1,nRegPorPagina:50,dDataPosicao:date,cExibeTodos:'S',lista_local_estoque:'TODOS',lista_produtos:part.map(([cCodigo])=>({cCodigo}))})
  for(const row of part){
   const matches=r.produtos.filter(x=>str(x.cCodigo)===row[0])
   const raw=str(matches[0]?.fisico)
   if(matches.length!==1||!raw||!Number.isFinite(Number(raw)))throw Error('Saldo incompleto: '+row[0])
   row.push(Number(raw))
  }
 }
 const quote=v=>{const x=String(v);if(typeof v==='string'&&/^[=+@-]/.test(x))throw Error('Valor potencialmente inseguro para planilhas. Revise o cadastro.');return '"'+x.replace(/[\r\n\t]/g,' ').replaceAll('"','""')+'"'}
 return {key,label:group.label,csv:[['Código','Descrição','EAN','Saldo físico'],...rows].map(r=>r.map(quote).join(';')).join('\r\n')}
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const result=await snapshot(process.argv[2]||'listar')
  if(result.list)console.table(result.list)
  else{
   const file='posicao-'+Date.now()+'.csv'
   await writeFile(file,result.csv,{flag:'wx',mode:0o600})
   console.log(result.key,result.label,file)
  }
 }catch(e){console.error(e.message);process.exitCode=1}
}
