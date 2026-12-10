import { describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { assertBookingWithinSchedule } from '../services';
const company='00000000-0000-4000-8000-000000000001';
const master='00000000-0000-4000-8000-000000000002';
const starts=new Date('2020-01-05T08:00:00Z'), ends=new Date('2020-01-05T10:00:00Z');
function fixture(shift:Record<string,unknown>={start_time:'10:00',end_time:'20:00',city:'Москва',is_day_off:false}){
 const query=vi.fn(async(sql:string, _values?: unknown[])=>({rows:sql.includes('company_profile')?[{timezone:'Europe/Moscow'}]:[shift]}));
 return {query,client:{query} as unknown as PoolClient};
}
describe('server-only опция helper не ослабляет public/PATCH по умолчанию',()=>{
 it('по умолчанию PAST_TIME до чтения графика',async()=>{
  const {client,query}=fixture();
  await expect(assertBookingWithinSchedule(client,company,master,starts,ends,'Москва')).rejects.toMatchObject({status:400,code:'PAST_TIME'});
  expect(query).not.toHaveBeenCalled();
 });
 it('явная серверная allowPast сохраняет дату, TZ и город при проверке смены',async()=>{
  const {client,query}=fixture();
  await expect(assertBookingWithinSchedule(client,company,master,starts,ends,'Москва',{allowPast:true})).resolves.toBe('Москва');
  expect(query.mock.calls.find(([sql])=>sql.includes('master_schedules'))?.[1]).toEqual([company,master,'2020-01-05','Москва',false]);
 });
 it.each([{is_day_off:true,start_time:null,end_time:null},{is_day_off:false,start_time:'14:00',end_time:'20:00'},{is_day_off:false,start_time:'10:00',end_time:'12:00'}])('allowPast не обходит смену: %j',async shift=>{
  const {client}=fixture(shift);
  await expect(assertBookingWithinSchedule(client,company,master,starts,ends,'Москва',{allowPast:true})).rejects.toMatchObject({code:'OUTSIDE_SCHEDULE'});
 });
});
