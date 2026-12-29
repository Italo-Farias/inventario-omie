import app from './index.js'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const d=new DatabaseSync(':memory:')
const DB={prepare(q){return{all:()=>({results:d.prepare(q).all()}),first:()=>d.prepare(q).get(),bind(...p){return{first:()=>d.prepare(q).get(...p),run:()=>({meta:d.prepare(q).run(...p)}),all:()=>({results:d.prepare(q).all(...p)})}},run:()=>d.exec(q)}},batch:a=>a.map(s=>s.run())}
const key=crypto.randomUUID(),env={DB,SETUP_HASH:createHash('sha256').update(key).digest('hex')},tokens=[]
async function send(i,op,x={}){let a=await app.fetch(new Request('https://test/api',{method:'POST',headers:{authorization:tokens[i]||'','content-type':'application/json'},body:JSON.stringify({op,...x})}),env);return a.json()}
let {pins}=await send(3,'setup',{key})
assert.equal(new Set(pins).size,4)
for(let i=0;i<4;i++) tokens.push((await send(i,'login',{i,pin:pins[i]})).token)
let {r}=await send(3,'open',{family:'Teste',items:['A','B','C','D'].map(sku=>({sku,name:sku,stock:5}))})
assert.ok(r)
const save=(i,sku,...lines)=>send(i,'save',{r,sku,lines})
assert.ok((await save(2,'A',{q:1})).error)
for(let i of [0,1]){
 let x=await save(i,'A',{q:1});assert.equal('stock' in x.items[0],false)
 await save(i,'B',{q:2,lot:i?'B':''})
 await save(i,'C',{q:i})
 await save(i,'D',...(i?[{q:6,exp:'2028-02'},{q:6,exp:'2028-02'}]:[{q:12,exp:'2028-02'}]))
}
assert.ok((await save(0,'A',{q:9})).error)
assert.deepEqual((await send(2,'state')).items.map(p=>p.sku),['B','C'])
await save(2,'B',{q:2,lot:'B'})
await save(2,'C',{q:2})
let review=(await send(3,'state')).items[2]
assert.ok(review.pending&&!review.stock&&!review.records)
assert.ok((await send(3,'close',{r})).error)
assert.equal((await save(3,'C',{q:3})).items[2].final[0].q,3)
const reopen={r,sku:'C',version:0,reason:'Quantidade incorreta'}
assert.ok((await send(1,'recount',reopen)).error)
const reset=await send(3,'recount',reopen)
assert.ok(reset.items[0].final)
assert.equal(reset.items[2].final,null)
assert.ok((await send(3,'close',{r})).error)
assert.ok((await save(3,'C',{q:2})).error)
for(const i of [0,1]){
 const item=(await send(i,'state')).items[2]
 assert.ok(item.pending&&!item.mine&&!item.previous)
 assert.ok((await save(i,'C',{q:1})).error)
 await send(i,'save',{r,sku:'C',version:1,lines:[{q:5}]})
}
assert.ok((await send(3,'recount',reopen)).error)
const correct=(await send(3,'state')).items[2]
assert.equal(correct.previous[0].rows.length,4)
assert.equal(correct.final[0].q,5)
assert.deepEqual(await send(3,'close',{r}),{})
assert.ok((await send(3,'recount',{...reopen,version:1,history:r})).error)
assert.equal((await send(3,'state',{history:r})).items.length,4)

const params={family:'Teste',items:[{sku:'A',name:'Um',stock:0},{sku:'B',name:'Dois',stock:5}]}
const aberto=skus=>send(3,'open',{...params,spot:{period:'2027-01-05',skus}})
assert.ok((await aberto(['C'])).error)
const x=await aberto(['A'])
assert.equal(x.items.length,1)
assert.equal(x.items[0].sku,'A')
assert.ok((await aberto(['B'])).error)
assert.equal((await send(3,'state',{history:r})).items.length,4)
const html=await (await app.fetch(new Request('https://test/'),env)).text()
new Function(html.split('<script>')[1].split('</script>')[0])
console.log('OK: acesso, contagem cega, revisão, histórico e amostra')
import {snapshot} from './omie.mjs'
const catalog={total_de_paginas:1,produto_servico_cadastro:[{codigo_familia:7,codigo:'073',descricao:'Exemplo'}]}
const mock=qty=>async (path,call,p)=>{
 if(call==='ListarProdutos')return catalog
 assert.equal(call,'ListarPosEstoque')
 assert.deepEqual(p.lista_produtos,[{cCodigo:'073'}])
 return {produtos:[{cCodigo:'073',fisico:qty}]}
}
assert.match((await snapshot('sortear',mock(0))).csv,/"073";"Exemplo";"";"0"/)
await assert.rejects(snapshot('7',mock(null)),/incompleto/)
console.log('OK: leitura simulada, zero real e saldo ausente')
