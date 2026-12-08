import { describe,it,expect,vi } from 'vitest';
vi.mock('../db',()=>({pool:{query:vi.fn(async()=>({rows:[]}))}}));
import * as runtime from '../ai/scenario-runtime';
const rules=runtime as any;
describe('Слот сценария — данные для Jev, не выбор темы',()=>{
  it('экспортирует проверку ответов на доставленные поля',()=>{expect(rules).toHaveProperty('scenarioSlotAnswer');});
  it.each([
    ['city','Москва',true],['city','в Каспийске',true],['city','Москва, можно при диабете?',false],['city','65',false],
    ['weight','65 кг',true],['weight','Вес 72',true],['weight','65, противопоказания?',false],['weight','Москва',false],
    ['zone','живот',true],['zone','руки',true],['zone','живот болит',false],['zone','запишите на живот',false],
    ['none','+',true],['none','да',true],['none','новая услуга',false],
  ])('%s / %s -> %s',(field,text,expected)=>{expect(rules.scenarioSlotAnswer(field,text)).toBe(expected);});
});
