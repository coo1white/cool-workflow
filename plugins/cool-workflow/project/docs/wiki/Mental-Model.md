# Mental Model

*Why CW is made the way it is, and when it is worth using. For how it works, see
[Architecture](Architecture.md).*

## The problem is not a dumb model

For a quick question, one long prompt to an agent is fine. When the work gets
long, or runs in many parts, or matters a lot, the same things go wrong:

- The work is lost in chat history. You can scroll it, but not check it.
- Nobody can say which parts ran, and what each one gave back.
- The agent says "done", and nothing shows what that rests on.
- When something is wrong, you cannot point at the step where it went wrong.

A smarter model does not mend this. What is missing is a way to **see** the work.
So CW does not try to make the model better. It keeps the books: what was asked,
what came back, and the lines each answer rests on.

## The car

| Part | What it is |
| --- | --- |
| The car | **CW**: the frame, the dashboard, the black-box recorder |
| The engine | **The model**, inside your agent: it does the work |
| The fuel | **Tokens**: what you pay for and use up |

The company that makes the engine most often sells the fuel too. CW makes only the
car, so another engine can go in it. If CW made its own engine, it would be one
more seller, and no longer a neutral record. And you can trust a black box only if
you may open it and look at the wiring: that is why CW is open source.

## Four ideas

1. **The agent does the work, never CW.** CW calls no model API and holds no API
   key. That is a choice, not a gap. Who does the work and who keeps the record
   should not be the same.
2. **No evidence, no commit.** "Done" is not enough. The final answer must cite
   evidence, and each file and line in that list must exist, or the run does not
   end `complete` (a path with a space is looked up only when a line follows it).
   CW does not make up a reason in its place.
3. **Everything is a file.** A run is plain JSON and Markdown on your own disk.
   You can read it, compare it with another run, go on with it, or hand it to
   someone who checks it offline.
4. **Any agent.** The agent is a command. Change it with one flag, and the record
   has the same form.

## What CW will not do

- Run a model, or hold an agent's key.
- Keep the truth in a hosted dashboard. The files on your disk are the record.
- Act as if a step went well. When something is missing or wrong, it stops and
  says so.
- Say that an answer is true. It shows you where to look. See
  [Trust And Audit](Trust-And-Audit.md).
- Take the place of your tests or your CI. `cw check` only keeps a receipt that
  they ran.

## When it is worth it

A question goes to 14 workers, so it takes minutes and spends tokens. That is a
good trade when being wrong costs more than the wait.

**Good for**

- a question about a codebase whose answer others will act on;
- a review you must be able to show later, or hand to someone else;
- a team that uses more than one agent and wants one form of record.

**Too much for**

- a quick look: ask your agent;
- work where you talk back and forth;
- making changes to code: CW asks and reports, and its plan is fixed.

---

**Next:** [Getting Started](Getting-Started.md) to run it ·
[Glossary](Glossary.md) for the words ·
[Origin Story](Origin-Story.md) for where the idea came from.
