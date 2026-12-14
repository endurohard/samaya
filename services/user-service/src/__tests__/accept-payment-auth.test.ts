import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import bcrypt from 'bcryptjs';
const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../db', () => ({ pool: { query, connect: async () => ({ query, release() {} }) } }));
import routes from '../auth.routes';
import { login, refresh, AuthError } from '../auth.service';
import { signAccess, verifyAccess } from '../jwt';
const company='00000000-0000-4000-8000-000000000001';
const id='00000000-0000-4000-8000-000000000002';
let server: Server, url: string;
let user: Record<string, any>;
beforeAll(async () => {
 user={id,company_id:company,email:'accept_payment@local.invalid',phone:null,full_name:'Тест',role:'admin',is_active:true,password_hash:await bcrypt.hash('local-test-password',4),permissions:{}};
 query.mockImplementation(async (sql: string, values: any[] = []) => {
  if(sql.includes('UPDATE users.users')) {user.permissions=JSON.parse(values[2]);return {rows:[user]};}
  if(sql.includes('FROM users.refresh_tokens'))return {rows:[{...user,rt_id:id,expires_at:'2099-01-01',revoked_at:null}]};
  if(sql.includes('FROM users.users'))return {rows:[user]};
  return {rows:[]};
 });
 const app=express();app.use(express.json());app.use('/api/auth',routes);
 app.use((err: any,_req: any,res: any,_next: any)=>res.status(err instanceof AuthError?err.status:500).json({error:err.message}));
 await new Promise<void>(resolve=>{server=app.listen(0,'127.0.0.1',resolve);});
 url=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth`;
});
afterAll(()=>server.close());
async function call(path: string, token: string, body?: any) {
 const r=await fetch(url+path,{method:body?'PATCH':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:body&&JSON.stringify(body)});
 return {status:r.status,body:await r.json()};
}
describe('каталог → PATCH whitelist → настоящий signed JWT login/refresh',()=>{
 it('admin false → персональный true → refresh false; старый JWT не отзывается мгновенно',async()=>{
  const owner=await signAccess({sub:id,company_id:company,role:'owner'});
  const catalog=await call('/permissions-catalog',owner);
  expect(catalog.status).toBe(200);
  expect(catalog.body.modules.find((m:any)=>m.key==='bookings').actions).toContainEqual({key:'accept_payment',label:'Принимать оплату записи'});
  expect(catalog.body.role_defaults.admin['bookings.accept_payment']).toBe(false);
  const creds={company_id:company,email:user.email,password:'local-test-password'};
  const initial=await login(creds);
  expect((await verifyAccess(initial.access_token)).permissions?.['bookings.accept_payment']).toBe(false);
  const saved=await call(`/users/${id}`,owner,{permissions:{'bookings.accept_payment':true,'bookings.not_real':true}});
  expect(saved.status).toBe(200);expect(saved.body.permissions['bookings.accept_payment']).toBe(true);
  expect(user.permissions).toEqual({'bookings.accept_payment':true});
  const granted=await login(creds);
  expect((await verifyAccess(granted.access_token)).permissions?.['bookings.accept_payment']).toBe(true);
  expect((await verifyAccess((await refresh(granted.refresh_token)).access_token)).permissions?.['bookings.accept_payment']).toBe(true);
  const revoked=await call(`/users/${id}`,owner,{permissions:{'bookings.accept_payment':false}});
  expect(revoked.body.permissions['bookings.accept_payment']).toBe(false);
  expect((await verifyAccess((await refresh(initial.refresh_token)).access_token)).permissions?.['bookings.accept_payment']).toBe(false);
  expect((await verifyAccess(granted.access_token)).permissions?.['bookings.accept_payment']).toBe(true);
 });
});