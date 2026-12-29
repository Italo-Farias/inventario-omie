import {randomBytes,createHash} from 'node:crypto'
if(!process.argv[2]){
 const key=randomBytes(32).toString('hex')
 console.log('Chave local:',key,'\nSETUP_HASH:',createHash('sha256').update(key).digest('hex'))
}else{
 const url=new URL('/api',process.argv[2])
 if(url.protocol!=='https:'||!process.env.SETUP_KEY)throw Error('Use HTTPS e defina SETUP_KEY.')
 const r=await fetch(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'setup',key:process.env.SETUP_KEY})})
 const data=await r.json()
 if(!data.pins)throw Error(data.error||'Ativação não confirmada.')
 console.log('PINs individuais (A, B, Conferente, Administrador):',data.pins)
}