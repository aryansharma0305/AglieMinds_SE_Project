# Rough architecture

AI client -> our MCP server -> services (search, ranking, playlist, account) -> YouTube api

Services also talk to python worker for scores, MongoDB and Redis. For login and approval a small web page opens in browser on localhost.

We are planning to make it one single application with modules inside (not microservices), because we are 3 people and microservices will be too much work to deploy and test. Each module like provider, scoring, quota should be behind an interface so we can replace it with fake one in tests.

Things which are still not clear to us:
- how exactly playlist approval will work so AI cant fake it
- how to track quota correctly if server restarts in between
- how docker will open browser for google login
- will TF-IDF be good enough for channel similarity, since channel has very less text


