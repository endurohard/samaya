/** Старые route-unit fixtures моделируют обычный LL без Contour-владельца.
 * Настоящие SQL, CAS, restart и ownership проверяются в contour-city-pg.test.ts;
 * пустой rows[] прежней DB-заглушки теперь означает неисправность, а не legacy.
 */
export const legacyScenarioFixture = {
  loadScenario: async (company_id: string, channel: string, thread_id: string) => ({
    company_id, channel, thread_id, owner: 'legacy', version:'1', active:true,
  }),
  advanceScenario: async (scenario: any, owner: string) => ({...scenario, owner, version:'2'}),
  scenarioCurrent: async () => true,
};
