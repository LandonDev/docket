import { describe, expect, it } from 'vitest'
import { noteChange, testRunNote, TESTS_CHOSEN, testsSkipped, type TestNotes } from './testRunNote'

describe('the line on a test run\'s result', () => {
  it('says once a turn that the tests were chosen, from the command that starts them or what a runner prints', () => {
    for (const [command, output] of [
      ['bash ./mvnw.sh -q test -Dtest=CartTest', ''],
      ['bun x vitest run src/cart.test.ts', ' Test Files  1 passed (1)\n      Tests  12 passed (12)\n'],
      ['./check', 'Tests run: 18, Failures: 0, Errors: 0, Skipped: 0'],
      ['./check', ' 12 pass\n 0 fail'],
      ['./check', 'test result: ok. 5 passed; 0 failed; 0 ignored'],
      ['./check', 'run 20 fail 0 err 0 skip 0']
    ]) {
      const notes: TestNotes = { changed: true }
      expect(testRunNote(command, output, notes), `${command} | ${output}`).toBe(TESTS_CHOSEN)
      expect(testRunNote(command, output, notes)).toBeNull()
    }
  })

  it('names skipped tests each time their number changes, before all else', () => {
    const notes: TestNotes = { changed: true }
    expect(testRunNote('mvn test', '[ERROR] Tests run: 40, Failures: 1, Errors: 0, Skipped: 3', notes)).toBe(`${testsSkipped(3)}\n${TESTS_CHOSEN}`)
    expect(testRunNote('mvn test', 'Tests run: 40, Failures: 0, Errors: 0, Skipped: 3', notes)).toBeNull()
    expect(testRunNote('mvn test', 'Tests run: 40, Failures: 0, Errors: 0, Skipped: 0', notes)).toBeNull()
    expect(testRunNote('pytest', '3 passed, 1 skipped in 0.2s', notes)).toBe('1 test was skipped and checked nothing. First find out which, and why; only then land, or call this passed.')
  })

  it('leaves every other call alone', () => {
    for (const [command, output] of [['ls', 'a'], ['git pull', '4 files changed, 2 passed over'], ['cat rules.md', 'ten readers had passed 6, failed 1 and left 3 waiting'], ['grep -c skipped log', 'skipped: 3']])
      expect(testRunNote(command, output, { changed: true })).toBeNull()
  })

  it('says nothing to a thread that has changed nothing: a question starts no work', () => {
    const notes: TestNotes = {}
    noteChange('Bash', { command: 'cat src/a.ts; bun test' }, notes)
    expect(testRunNote('bun test', ' 6 pass\n 2 skip\n 0 fail', notes)).toBeNull()
    for (const [tool, command] of [['Edit', undefined], ['Write', undefined], ['Bash', 'git -C /r commit -qam x'], ['Bash', "sed -i 's/a/b/' a.ts"], ['Bash', "python3 - <<'E'\nopen('a','w').write('b')\nE"], ['Bash', "cat >> a.ts <<'E'\nx\nE"]] as const) {
      const own: TestNotes = {}
      noteChange(tool, { command }, own)
      expect(own.changed, `${tool} ${command}`).toBe(true)
    }
  })

  it('takes output thrown away or sent to another stream for no change, and a file written beside it for one', () => {
    const changed = (command: string): boolean => {
      const notes: TestNotes = {}
      noteChange('Bash', { command }, notes)
      return !!notes.changed
    }
    for (const command of ['cat a.ts 2>/dev/null', 'cat a.ts 2> /dev/null; bun test', 'cat a.ts >/dev/null 2>&1', 'cat a.ts &>/dev/null', 'cat a.ts 2>>/dev/null', 'cat a.ts >&2', 'bun test 2>&1 | tee /dev/null'])
      expect(changed(command), command).toBe(false)
    for (const command of ['cat > a.ts', "cat <<E > a.ts 2>/dev/null\nx\nE", 'cat b.ts >> a.ts 2>&1', 'cat b.ts 2>/dev/null > a.ts'])
      expect(changed(command), command).toBe(true)
  })
})
