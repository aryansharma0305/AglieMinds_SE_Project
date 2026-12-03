My part is FR-1, and then login, playlist creation and quiz. Basically everything which touches the users account or saves something for them. Overall plan is in [[stage-1-plan]].

**FR-1** is done in basic form (commit `143b221`). Seed video -> keywords from python -> search upto 4 pages / 100 candidates -> TF-IDF rank -> sort by score then id. Still pending things: `get_video` tool is not there (local-check needs it), and no nock tests for the live provider.

**FR-6 login** - I will do this first because FR-5 and Jos's FR-3, FR-4 need a connected account. OAuth code flow with PKCE and a loopback callback on 127.0.0.1, state expires in 5 min. read mode = youtube.readonly, curate mode = youtube.force-ssl. Refresh token goes in OS keychain, mongo only keeps a reference. Disconnect deletes all local data and revokes on google side if possible. I will give a dummy `AccountContext` early so others are not blocked.

**FR-5 playlist** - this is the biggest one. Flow is propose -> preview -> user approves on local page -> create. Videos are picked greedy by similarity untill total time fits, constraints are never relaxed by us. Proposal expires in 10 min and any edit makes a new revision. Approval only by POST from local page with csrf token, AI client cant approve. Before creating recheck everything again, and use idempotency key so same request dont make 2 playlists. If it fails in between save what happened so we can resume only missing items.

**FR-11 quiz** - user gives transcript or notes, server stores it with hash. AI client makes the questions, server only validates them (4 choices, one answer, quoted excerpt must exactly match). No LLM call from our server.

I also own mongo setup since all my FRs save data there.

Skill: video-to-playlist, this is the main demo one so I will make it after FR-5 is stable.

For stage 1 I will do AGENTS.md, branch protection, and research notes on OAuth + PKCE, youtube scopes, idempotency keys and csrf. ADR for the approval design.

One worry - negative cases in FR-5 (no approval, expired, forged) must give zero writes to youtube. Will write those tests first before the actual create code.
