export type ScenarioPrice = {part:number;source:string;zone_key:string;city:string;weight?:number|null;amount:number};
export const scenarioMoney=(amount:number)=>`${amount.toLocaleString('ru-RU').replace(/\u00a0/g,' ')} ₽`;

// Точное совпадение с рендером не исключает «1{price}». До ближайшего слова
// разделители не отделяют число от цены, в том числе между двумя подстановками.
function safePriceBoundaries(source:string):boolean {
  const chunks=source.split('{price}');
  return chunks.every((chunk,i)=>{
    const text=chunk.normalize('NFKC').replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}\p{M}]/gu,'');
    const edges=text.split(/\p{L}+/u);
    if(i>0 && i<chunks.length-1 && edges.length===1) return false;
    const safe=(edge:string)=>{
      if(/[\p{N}\p{Sm}\p{Sc}%‰➕➖➗✖]/u.test(edge)) return false;
      // Тире с пробелами между подписью и ценой — разделитель, а не знак суммы.
      return !/\p{Pd}/u.test(edge) || (edges.length>1 && /^[»”)]?\s+[—–-]\s+[(«“]?$/u.test(edge));
    };
    return (i===0 || safe(edges[0])) && (i===chunks.length-1 || safe(edges[edges.length-1]));
  });
}

// Источник и индекс создаёт только сервер. Перед Graph проверяем их по сохранённому
// payload, а саму сумму — под блокировкой по текущему прайсу в scenario-delivery.
export function scenarioSafetyText(parts:readonly {type:string;text?:string}[], prices:ScenarioPrice[], city:string|null):string|null {
  const texts=parts.map(p=>p.type==='text'?p.text:undefined);
  const seen=new Set<number>();
  for(const p of prices) {
    if(!Number.isInteger(p.part)||seen.has(p.part)||p.city!==city||!['moscow','kaspiysk'].includes(p.city)
      || !Number.isFinite(p.amount)||p.amount<=0||!p.source?.includes('{price}')||!safePriceBoundaries(p.source)
      || texts[p.part]!==p.source.replaceAll('{price}',scenarioMoney(p.amount))) return null;
    seen.add(p.part);
    // Не доверяем вписанной вручную дополнительной сумме и противоречивой подписи.
    const literal=p.source.replaceAll('{price}','•');
    if(/\d[\s.,]*\d[\s.,]*\d|₽|\d\s*(?:тыс|руб|[кk](?![а-яёa-z]))/iu.test(literal)
      || (p.city==='moscow'?/каспийск|kaspiysk/iu:/москв|мск|moscow/iu).test(literal)
      || (p.zone_key!=='contour_lift' && /contour[\s_-]*lift|контур[\s_-]*лифт/iu.test(literal))) return null;
    texts[p.part]=literal;
  }
  return texts.filter(t=>t!==undefined).join('\n\n');
}
