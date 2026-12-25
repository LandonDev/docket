import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { noteChange, SAID_AGAIN, skippedOn, testRunNote as noteOf, TESTS_CHOSEN, testsSkipped, unreadNote, type TestNotes } from './testRunNote'

const testRunNote = (command: string, output: string, notes: TestNotes, message?: string, cwd = '/nowhere') => noteOf(command, output, cwd, notes, message)

describe('the line on a test run\'s result', () => {
  it('says once that the tests were chosen, from the command that starts them or what a runner prints', async () => {
    for (const [command, output] of [
      ['bash ./mvnw.sh -q test -Dtest=CartTest', ''],
      ['bun x vitest run src/cart.test.ts', ' Test Files  1 passed (1)\n      Tests  12 passed (12)\n'],
      ['./check', 'Tests run: 18, Failures: 0, Errors: 0, Skipped: 0'],
      ['./check', ' 12 pass\n 0 fail'],
      ['./check', 'test result: ok. 5 passed; 0 failed; 0 ignored'],
      ['./check', 'run 20 fail 0 err 0 skip 0']
    ]) {
      const notes: TestNotes = { changed: true }
      expect(await testRunNote(command, output, notes), `${command} | ${output}`).toBe(TESTS_CHOSEN)
      expect(await testRunNote(command, output, notes)).toBeNull()
    }
  })

  it('names skipped tests each time their number changes, before all else', async () => {
    const notes: TestNotes = { changed: true }
    expect(await testRunNote('mvn test', '[ERROR] Tests run: 40, Failures: 1, Errors: 0, Skipped: 3', notes)).toBe(`${testsSkipped(3)}\n${TESTS_CHOSEN}`)
    expect(await testRunNote('mvn test', 'Tests run: 40, Failures: 0, Errors: 0, Skipped: 3', notes)).toBeNull()
    expect(await testRunNote('mvn test', 'Tests run: 40, Failures: 0, Errors: 0, Skipped: 0', notes)).toBeNull()
    expect(await testRunNote('pytest', '3 passed, 1 skipped in 0.2s', notes)).toBe('1 test was skipped and checked nothing. First find out which, and why; only then land, or call this passed.')
  })

  it('reads the skipped tests of a line whether the word or the number stands first', async () => {
    for (const [line, skipped] of [
      ['tests 1882 fail 0 err 0 skipped 3', 3],
      ['Tests run: 12, Failures: 0, Errors: 0, Skipped: 3', 3],
      ['      Tests  12 passed | 3 skipped (15)', 3],
      ['3 skipped 12 passed', 3],
      ['12 pass 0 fail 3 skip 5 todo', 3],
      [' 3 skip', 3],
      ['Tests:       3 skipped, 12 passed, 15 total', 3],
      ['===== 12 passed, 3 skipped in 1.2s =====', 3],
      ['test result: ok. 12 passed; 0 failed; 3 ignored', 0],
      ['run=12 fail=0 skipped=3', 3],
      ['tests="12" errors="0" skipped="3" failures="0"', 3],
      ['skipped 0', 0],
      ['0 skipped', 0],
      ['tests 12 fail 0 skipped 0', 0],
      ['Tests 0 failed 3 skipped 12 passed', 3],
      ['run: 12 skipped: 3 failed: 0', 3],
      ['total 12 skipped 3', 3],
      ['12 tests, 3 skipped, 9 passed', 3],
      ['skip 3 pass 12 fail 0', 3],
      ['pass 12 skip 3 fail 0', 3],
      ['12 passed 3 skipped 0 failed', 3],
      ['3 skipped 12 passed 1 failed', 3],
      ['tests 12 fail 0 skipped 3 time 5s', 3],
      ['  tests 919 skipped 9', 9],
      ['919 tests 0 fail 0 err 9 skipped', 9]
    ] as const)
      expect(skippedOn(line), line).toBe(skipped)
    // The most over all lines of a run.
    expect(await testRunNote('./sum', 'tests 1882 fail 0 err 0 skipped 3\ntests 40 fail 0 err 0 skipped 0', { changed: true })).toBe(`${testsSkipped(3)}\n${TESTS_CHOSEN}`)
  })

  it('leaves every other call alone', async () => {
    for (const [command, output] of [['ls', 'a'], ['git pull', '4 files changed, 2 passed over'], ['cat rules.md', 'ten readers had passed 6, failed 1 and left 3 waiting'], ['grep -c skipped log', 'skipped: 3']])
      expect(await testRunNote(command, output, { changed: true })).toBeNull()
  })

  it('says nothing to a thread that has changed nothing: a question starts no work', async () => {
    const notes: TestNotes = {}
    noteChange('Bash', { command: 'cat src/a.ts; bun test' }, notes)
    expect(await testRunNote('bun test', ' 6 pass\n 2 skip\n 0 fail', notes)).toBeNull()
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

  it('says it again once the last time is far back, and from the start after a message to the thread', async () => {
    const notes: TestNotes = { changed: true, calls: 3 }
    expect(await testRunNote('bun test', ' 4 pass', notes)).toBe(TESTS_CHOSEN)
    notes.calls = 2 + SAID_AGAIN
    expect(await testRunNote('bun test', ' 4 pass', notes)).toBeNull()
    notes.calls = 3 + SAID_AGAIN
    expect(await testRunNote('bun test', ' 4 pass', notes)).toBe(TESTS_CHOSEN)
    expect(await testRunNote('bun test', ' 4 pass', { changed: notes.changed })).toBe(TESTS_CHOSEN)
  })

  it('holds what lands or asks for a review in the message whose test run carries a line, and in no other', async () => {
    const notes: TestNotes = { changed: true }
    expect(unreadNote(notes, 'msg_1')).toBe(false)
    await testRunNote('bun test', ' 4 pass', notes, 'msg_1')
    expect(unreadNote(notes, 'msg_1')).toBe(true)
    // The next message has read it: its first call goes, and every one after, beside another test run too.
    expect(unreadNote(notes, 'msg_2')).toBe(false)
    expect(await testRunNote('bun test', ' 4 pass', notes, 'msg_2')).toBeNull()
    expect(unreadNote(notes, 'msg_2')).toBe(false)
    // A harness that names no message holds nothing.
    expect(unreadNote({ changed: true, saidIn: undefined }, undefined)).toBe(false)
  })

  it("reads skipped tests from the report files a thread's own sum names, and guesses at none", async () => {
    const root = mkdtempSync(join(tmpdir(), 'reports-'))
    const dir = join(root, 'clone/target/surefire-reports')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'TEST-a.CartTest.xml'), '<?xml version="1.0"?>\n<testsuite name="a.CartTest" tests="5" errors="0" skipped="4" failures="0">\n<testcase name="skipped" time="1"/></testsuite>')
    writeFileSync(join(dir, 'TEST-a.VanTest.xml'), '<testsuite name="a.VanTest" tests="5" errors="0" skipped="5" failures="0"></testsuite>')
    writeFileSync(join(dir, 'a.CartTest.txt'), 'Test set: a.CartTest\nTests run: 5, Failures: 0, Errors: 0, Skipped: 4, Time elapsed: 1 s\n')
    const say = (command: string, output = '10 0 0 9') => testRunNote(command, output, { changed: true }, undefined, root)
    try {
      expect(await say(`cd ${root}/clone; python3 - <<'E'\nfor p in glob.glob('target/surefire-reports/TEST-*.xml'): x\nE`)).toBe(`${testsSkipped(9)}\n${TESTS_CHOSEN}`)
      expect(await say('cat clone/target/surefire-reports/*.txt | awk x')).toBe(`${testsSkipped(4)}\n${TESTS_CHOSEN}`)
      expect(await say(`cat ${dir}/TEST-a.V*.xml ${dir}/TEST-*.xml | awk x`)).toBe(`${testsSkipped(9)}\n${TESTS_CHOSEN}`)
      // The output has a count of its own: the larger of the two.
      expect(await say('cat clone/target/surefire-reports/*.txt | ./sum', 'tests 5 fail 0 err 0 skipped 0')).toBe(`${testsSkipped(4)}\n${TESTS_CHOSEN}`)
      expect(await say('cat clone/target/surefire-reports/*.txt | ./sum', 'tests 9 fail 0 err 0 skipped 7')).toBe(`${testsSkipped(7)}\n${TESTS_CHOSEN}`)
      for (const command of ['cat $R/target/surefire-reports/*.txt | awk x', 'cd $C; cat target/surefire-reports/*.txt | awk x', 'cat other/target/surefire-reports/*.txt | awk x', 'ls clone/target/surefire-reports']) expect(await say(command), command).toBeNull()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
