# Agile Minds - Second Brain

Our notes for the YouTube Video Intelligence MCP Server (Aryan, Jos, Karan). Start with how we work in [[engineering-workflow]] and how we test in [[testing-and-verification]]. The plans and reviews are under "Stage notes".

## Submission 2 (design)

Review note: [[submission-2-design-review]] · Decisions: [ADRs](../DOCS/adr/README.md) · [Design document](../DOCS/Agile_Minds_Design_Document.pdf)

## Submission 3 (testing)

Plan: [[submission-3-testing-plan]] · Review: [[submission-3-testing-review]] · [Testing report](../DOCS/testing.md) · [Defects](../DOCS/defects.md) · [Traceability](../DOCS/traceability.md) · [Video-to-playlist skill](../skills/video-to-playlist/SKILL.md)

## Feature stage notes

These stages follow the FR numbers, not the course submissions.

Stage 0 (archived): first discussion in [[about-mcp]], [[features]], [[tech-stack]], [[rough-architecture]] and [[our-approach]].

Stage 1: [[stage-1-plan]] - Aryan's overall plan and the split of work.

Our own notes: [[aryan-sharma]] · [[jos-samuel]] · [[karan-mansuria]]

Stage 2: [[stage-2-plan]] - Karan's plan and thought process for FR-2 similar channels.

FR-2 checks and results: [[fr2-review]].

Stage 3: [[stage-3-plan]] - Jos's plan for FR-3 personalised recommendations.

FR-3 checks and results: [[fr3-review]].

Stage 4: [[stage-4-plan]] - Jos's plan for FR-4 engagement analysis.

FR-4 checks and results: [[fr4-review]].

Stage 5-6: [[stage-5-6-plan]] - Aryan's plan for FR-6 login and FR-5 playlist creation. Thoughts in [[fr6-login-thoughts]] and [[fr5-playlist-thoughts]].

FR-5 and FR-6 checks and results: [[fr5-fr6-review]].

Stage 7-8: [[stage-7-8-plan]] - Jos's plan for FR-7 tool contracts and FR-8 quota management.

FR-7 and FR-8 checks and results: [[fr7-fr8-review]].

Stage 9: [[stage-9-plan]] - Karan Mansuria's thought process and plan for FR-9 video and playlist comparison.

FR-9 checks and results: [[fr9-review]].

Stage 10: [[stage-10-plan]] - Karan Mansuria's thought process for FR-10 topic connections and learning paths.

FR-10 checks and results: [[fr10-review]].

Stage 11: [[stage-11-plan]] - Aryan's plan for FR-11 quiz from user given transcripts or notes.

FR-11 checks and results: [[fr11-review]].

NFR fixes after Submission 3, and what still has to be run: [[nfr-fixes-review]].

## Brain workflow

[brain-ingest](../skills/brain/brain-ingest/SKILL.md) captures sourced, cleaned drafts in the inbox. [brain-refine](../skills/brain/brain-refine/SKILL.md) organises them; [brain-query](../skills/brain/brain-query/SKILL.md) uses the linked notes to answer questions and draft documents. New material connects to the existing feature notes and ADRs. Intake evaluation results are part of the [[submission-3-testing-review]] follow-up.

## Folders

PARA: `inbox` for new notes, `projects` for stage work, `areas` for ongoing work, `resources` for reference notes, `archive` for finished or replaced ones. Details are in [[engineering-workflow]]. Every run gets a line in [[log]].
