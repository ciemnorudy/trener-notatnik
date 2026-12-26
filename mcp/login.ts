import { createInterface } from 'node:readline'
import { AUTH_FILE, client } from './supabase'

/** Jednorazowe logowanie agenta (A2): e-mail i hasło wpisuje właściciel konta w swoim terminalu. Hasło nie jest zapisywane. */

function ask(q: string, hidden = false): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  if (hidden) {
    const r = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream }
    r._writeToOutput = (s: string) => { if (s.includes(q)) r.output.write(s) }
  }
  return new Promise((res) => rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); res(a) }))
}

const sb = client()
if (process.argv.includes('--wyloguj')) {
  await sb.auth.signOut({ scope: 'local' })
  console.log('Agent wylogowany.')
  process.exit(0)
}
const email = (await ask('E-mail konta w aplikacji: ')).trim()
const password = await ask('Hasło: ', true)
const { data, error } = await sb.auth.signInWithPassword({ email, password })
if (error || !data.session) {
  console.error(error?.message === 'Invalid login credentials' ? 'Zły e-mail albo hasło.' : `Nie udało się: ${error?.message ?? 'brak sesji'}`)
  process.exit(1)
}
console.log(`Zalogowano jako ${data.session.user.email}. Sesja agenta: ${AUTH_FILE}`)
process.exit(0)
