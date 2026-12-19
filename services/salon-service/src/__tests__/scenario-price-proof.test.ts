import { expect, it } from 'vitest';
import { scenarioSafetyText } from '../ai/scenario-price-proof';

const source='Стоимость Contour Lift — {price}';
const proof={part:0,source,zone_key:'contour_lift',city:'moscow',amount:400000};
const part={type:'text',text:'Стоимость Contour Lift — 400 000 ₽'};
it('проверяет точный результат подстановки, не распознавая заново сумму из прайса',()=>{
  expect(scenarioSafetyText([part],[proof],'moscow')).toBe('Стоимость Contour Lift — •');
  expect(scenarioSafetyText([part],[proof],'kaspiysk')).toBeNull();
  expect(scenarioSafetyText([part],[{...proof,amount:300000}],'moscow')).toBeNull();
  expect(scenarioSafetyText([part],[],'moscow')).toBe(part.text);
  expect(scenarioSafetyText([part,{type:'text',text:'Подбородок'}],[proof],'moscow')).toContain('Подбородок');
});
for(const greeting of ['', 'Здравствуйте!\n\n']) {
  const check=(template:string)=>{
    const source=greeting+template;
    return scenarioSafetyText([{type:'text',text:source.replaceAll('{price}','400 000 ₽')}],[{...proof,source}],'moscow');
  };
  it(`проверяет обе границы каждой цены, приветствие=${!!greeting}`,()=>{
    for(const value of ['1{price}','1 {price}','１\u202f{price}','١.\u200b{price}',"2’{price}",
      '1\u2060\u034f{price}','1 — {price}','-{price}','−\u200b {price}','+ {price}',
      '{price}0','{price}, 5','{price}\u00a0\u200d٢','{price}+','{price}%','➖{price}','{price}➕',
      '{price}{price}','{price} / {price}','{price}, итого: 1{price}','{price}0, итого: {price}']) {
      expect(check(`Стоимость Contour Lift — ${value}`),value).toBeNull();
    }
  });
  it(`сохраняет обычные ценовые шаблоны, приветствие=${!!greeting}`,()=>{
    for(const template of ['{price}',source,'Цена: {price}.','Стоимость - {price}!',
      'Стоимость за 1 сеанс — {price}', 'Цена ({price}), итого: {price}.',
      '«Contour Lift» — {price}', 'Стоимость —\n{price}', '{price} — стоимость процедуры']) {
      expect(check(template)).toBe(greeting+template.replaceAll('{price}','•'));
    }
  });
}
it('не доверяет дополнительной сумме, чужой услуге, городу и подмене части',()=>{
  for(const suffix of [' в Каспийске',' 150 тыс.',' 150 000 ₽',' 150000',' 300 руб.']) {
    expect(scenarioSafetyText([{...part,text:part.text+suffix}],[{...proof,source:source+suffix}],'moscow')).toBeNull();
  }
  expect(scenarioSafetyText([part],[{...proof,zone_key:'arms'}],'moscow')).toBeNull();
  expect(scenarioSafetyText([part],[{...proof,part:1}],'moscow')).toBeNull();
});
