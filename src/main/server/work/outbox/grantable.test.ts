import { describe, expect, it } from 'vitest'
import { NO_GRANT_FROM_CONSOLE, notGrantable, notGrantableWords } from './outbox'

/** A Microsoft form's link reaches people only on his press (shared/work/msforms.ts `hasFormLink`). */
describe("an act that carries a Microsoft form's link", () => {
  const mail = (text: string, html = `<p>${text}</p>`) => ({ id: 'ob_1', status: 'draft', message: { kind: 'mail', accountId: 'a', to: [{ address: 'dana@purdue.edu' }], subject: 'Sign up', text, html } })
  const reply = (text: string) => ({ chatId: 'ch_1', source: 'slack', chat: 'Esports staff', text })

  it('is not one with no such link: the builder, another host, plain words', () => {
    expect(notGrantable(mail('See you Friday.'))).toBe(false)
    expect(notGrantable(reply('Sign up at https://example.com/Pages/ResponsePage.aspx?id=AbCdEfGhIjKlMnOpQrStUvWx'))).toBe(false)
    expect(notGrantable(reply('I am editing https://forms.cloud.microsoft/Pages/DesignPageV2.aspx?subpage=design&id=AbCdEfGhIjKlMnOpQrStUvWx'))).toBe(false)
    expect(notGrantableWords({ read: { grantable: false } })).toBe(NO_GRANT_FROM_CONSOLE)
  })
})
