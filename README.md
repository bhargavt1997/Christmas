# Share the Joy | Christmas Greetings Tree

Live interactive Christmas greetings tree web application with persistent greeting storage.

## Run Locally

```bash
npm start
```

Open `http://localhost:3000` (tree view) or `http://localhost:3000/wish.html` (leave a greeting).

Run tests:

```bash
npm test
```

## Deploy to Render

1. Push this directory to a GitHub repository.
2. On [Render](https://render.com), click **New +** -> **Web Service** (or **Blueprint** to use `render.yaml`) and connect the repo.
3. Settings:
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/api/health`
4. **Persistent storage on Render**:
   - By default, greetings are stored in `data/greetings.json`.
   - On Render's free plan, the container filesystem resets on redeploys/restarts. To persist greetings permanently across restarts/redeploys on Render, attach a **Render Disk** (e.g. mount path `/var/data`) and set the environment variable `DATA_FILE=/var/data/greetings.json`.
