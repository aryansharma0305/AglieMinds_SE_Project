# Tech stack

- Language: first we thought python with FastMCP because scikit-learn is in python. But official MCP SDK is TypeScript and more examples are there, so now we are going with Node + TypeScript for server and a small python process only for scoring.
- Similarity: we are thinking about using embeddings or calling some LLM api for similarity. Most likely we will not, because it costs money, results change, and harder to test. Leaning towards TF-IDF + cosine similarity, it is simple and gives same result every time.
- YouTube data: only the official YouTube Data API v3. No scraping. Problem is quota, only 10000 units per day and one search is 100 units, so we have to be careful.
- Database: Karan is saying SQLite for simple, Jos is saying MongoDB. Right now we are going with MongoDB for saving accounts, playlist proposals, quiz etc. And Redis for cache and counting quota fast.
- Login: Google OAuth, the token has to be stored safely and not in code or database directly.
- Testing: Vitest for typescript, unittest for python. Use fake data (fixtures) so we dont waste quota in tests.
- Docker to run everything together.

