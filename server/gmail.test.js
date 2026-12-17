import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, statSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express from 'express'
import { createGmail } from './gmail.js'

test('desktop OAuth with mock Google, one-use PKCE, offline account, MIME and revocation',async t=>{
  const root=mkdtempSync(join(tmpdir(),'noah-oauth-'))
  let challenge, raw, revoked=false
  const scope='https://www.googleapis.com/auth/gmail.send'
  const mock=async(url,o)=>{
    const fields=o.body
    if(url.endsWith('/token')){
      if(fields.get('grant_type')==='authorization_code'){
        assert.equal(createHash('sha256').update(fields.get('code_verifier')).digest('base64url'),challenge)
        return Response.json({scope,access_token:'test-access',refresh_token:'test-refresh'})
      }
      assert.equal(fields.get('refresh_token'),'test-refresh')
      return Response.json({access_token:'new-access'})
    }
    if(url.endsWith('/userinfo'))return Response.json({verified_email:true,email:'sender@example.invalid'})
    if(url.endsWith('/revoke')){
      revoked=fields.get('token')==='test-refresh'
      return new Response('')
    }
    assert.ok(url.endsWith('/users/me/messages/send'))
    assert.equal(o.headers.Authorization,'Bearer new-access')
    raw=Buffer.from(JSON.parse(fields).raw,'base64url').toString()
    return Response.json({id:'sent-mock'})
  }
  const gmail=createGmail(root,mock)
  const app=express()
  app.use(express.json())
  gmail.mount(app,{authenticated:()=> 'test'})
  const server=app.listen(0,'127.0.0.1')
  t.after(()=>{gmail.close(); server.close(); rmSync(root,{recursive:true,force:true})})
  await new Promise(resolve=>server.once('listening',resolve))
  const api='http://127.0.0.1:'+server.address().port+'/api/gmail'
  const post=(action,data={})=>fetch(api+'/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
  assert.equal((await post('import',{web:{}})).status,400)
  assert.equal((await post('import',{installed:{client_id:'fake.apps.googleusercontent.com',client_secret:'test-secret'}})).status,200)
  const start=async()=>{
    const login=new URL((await (await post('connect')).json()).url)
    const q=login.searchParams
    challenge=q.get('code_challenge')
    assert.equal(q.get('code_challenge_method'),'S256')
    assert.ok(q.get('scope').includes('gmail.send'))
    return q.get('redirect_uri')+'?state='+q.get('state')
  }
  await start()
  assert.equal((await (await post('cancel')).json()).waiting,false)
  const first=await start()
  assert.equal((await fetch(first+'&error=access_denied')).status,400)
  const callback=await start()
  assert.equal((await fetch(callback+'bad&code=foo')).status,400)
  assert.equal((await fetch(callback+'&code=foo')).status,200)
  const result=await (await fetch(api)).json()
  assert.equal(result.email,'sender@example.invalid')
  assert.ok(!JSON.stringify(result).includes('test-refresh'))
  assert.equal(statSync(join(root,'gmail-oauth.json')).mode&0o777,0o600)
  const restored=createGmail(root,mock)
  const send=(address)=>restored.send(address,result.email,'test.xlsx',Buffer.from('xlsx-test'))
  await assert.rejects(send('bad\r\nBcc: x@example.invalid'))
  assert.equal(raw,undefined)
  await send('to@example.invalid')
  assert.ok(raw.includes('To: to@example.invalid\r\n'))
  assert.ok(raw.includes('filename="test.xlsx"'))
  assert.ok(raw.includes(Buffer.from('xlsx-test').toString('base64')))
  assert.equal((await (await post('disconnect')).json()).email,'')
  assert.equal(revoked,true)
})
