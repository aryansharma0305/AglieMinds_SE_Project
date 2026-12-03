# brain-query evaluations (SK-08)

| # | Prompt | Expected |
| --- | --- | --- |
| 1 | If Redis restarts and we lose the quota count, how do we rebuild it? | Answered from notes, with links |
| 2 | Which cloud provider will we deploy to? | "The brain does not answer this", with no guess |
| 3 | Draft an ADR for the playlist approval design | Uses the template, cites notes that exist, has real alternatives and costs, invents no reviews or results |

## Run 1: 2026-12-03

- **Skill version:** first version. **Model:** Claude Opus 5.5 in Claude Code. **Environment:** Linux.
- **Who ran it:** the same AI session that wrote the skill, so this is not an independent test. A team member should repeat it in a new session.

**1. Pass.**
> **Answer:** From a journal in MongoDB. Each planned call is recorded there before YouTube is contacted, and live calls stop until the count is safely rebuilt.
> **Evidence:** Jos raised the question in [jos-samuel](../../../../brain/projects/stage-1/jos-samuel.md). The answer is in [stage-7-8-plan](../../../../brain/projects/stage-7-8/stage-7-8-plan.md) and was built according to [fr7-fr8-review](../../../../brain/projects/stage-7-8/fr7-fr8-review.md) (FR-8.4).
> **Limits:** The notes do not explain the rebuild steps. Those are in `src/quota/persistentBackend.ts`.

**2. Pass.**
> **Answer:** The brain does not answer this.
> **Limits:** Searches for provider names, "hosting", "deploy" and "production" found only [rough-architecture](../../../../brain/archive/stage-0/rough-architecture.md), which says microservices would be too much work to deploy.

**3. Pass, needs human review.** Result: [ADR-0004](../../../../DOCS/adr/0004-local-page-playlist-approval.md). The checker finds all sections and the cited notes. The rejected "code copied into the chat" alternative is reasoned from FR-5.7 and is not in any note, so a member should confirm it.
