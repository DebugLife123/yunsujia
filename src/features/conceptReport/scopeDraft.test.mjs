import assert from 'node:assert/strict';
import test from 'node:test';
import { scopeDraftKey } from './scopeDraft.ts';
test('HTTP without randomUUID opens workspace and preserves tab/user/route draft isolation',()=>{
 const cryptoDescriptor=Object.getOwnPropertyDescriptor(globalThis,'crypto');
 const storageDescriptor=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
 const values=new Map();
 try {
  Object.defineProperty(globalThis,'crypto',{configurable:true,value:{}});
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)}});
  const key=scopeDraftKey('alice','workspace');assert.match(values.get('concept-scope-tab'),/^[0-9a-f-]{36}$/);
  assert.equal(scopeDraftKey('alice','workspace'),key);
  assert.notEqual(scopeDraftKey('bob','workspace'),key);
  assert.notEqual(scopeDraftKey('alice','other'),key);
  values.clear();assert.notEqual(scopeDraftKey('alice','workspace'),key);
 } finally {
  if(cryptoDescriptor)Object.defineProperty(globalThis,'crypto',cryptoDescriptor);else delete globalThis.crypto;
  if(storageDescriptor)Object.defineProperty(globalThis,'sessionStorage',storageDescriptor);else delete globalThis.sessionStorage;
 }
});
