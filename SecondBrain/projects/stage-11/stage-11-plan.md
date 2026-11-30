# Stage 11 - FR-11 quiz plan

Last FR left and its mine. FR-11 is making a study quiz for a video or a playlist. Important thing is the quiz should come only from the transcript or notes the user gives us, not from the video title or description. We cant download captions ourself (official caption download needs edit permission) and we are not calling any LLM from our server. So the AI client writes the questions, and our server only prepares the material and checks the questions.

So there will be 3 tools. `prepare_quiz` - user gives a video or playlist plus their text, we resolve the video (or first 100 playlist items, Karan already has this reading in FR-9 comparison so I will reuse it), and bind each text to its video id. If text is for a video which is not in that source, we fail it. We save a hash of the text and give back a `material_id` with evidence ids, and coverage saying which videos have text and which dont. `validate_quiz` - AI sends the draft questions, we check them. `delete_quiz` - delete the material and results.

Checking part is the main work. Each question needs 4 different choices, one answer (index 0 to 3), an explanation, a video link, and an excerpt. The excerpt must be found exactly in the text user gave, otherwise its made up. Also no duplicate questions, count between 1 and 20, and correct answer should not always be at same position. If something is wrong we return errors for each field so AI can fix it, never success. If valid we return questions and answer key seperately, and clearly say that this only checks format and source, not that the facts are actually correct.

Material will expire after some time and only the owner can use it (connected channel, or the same MCP session if not logged in). It will be in memory for now like my FR-5 stuff. Quiz never touches youtube and dont need playlist approval, so its much simpler than FR-5. Still have to treat user text as untrusted, so no instructions from it should change anything.

Doubt - how long should material live? SRS dont say exact time, I am thinking 30 min. Also need to fix the 10 question test fixture with human checked answers for TQ-9.
