# Decodr

**Understand any React codebase in minutes.**

Decodr analyses a React + TypeScript project and shows how it fits together: its components, how they depend on each other, and its routes. You can then ask questions about the code in plain English.

**Live:** https://decodr-web.imsrb.in

---

## Features

- **Folder upload** — pick a project folder. Only source files are uploaded; `node_modules` and build output are skipped.
- **Code analysis** — finds components, hooks, imports and routes using the TypeScript Compiler API.
- **Component graph** — an interactive map of which components use which.
- **Dashboard** — project stats, the folder structure, and the largest and most-used components.
- **Explain** — ask questions about the code and get streamed answers based on the project's real files.
- **Private by default** — no sign-up needed. Each visitor sees only their own uploads, which are deleted after 48 hours.

---

## How it works

1. The browser uploads the project's source files.
2. The backend parses each file with the TypeScript Compiler API and saves the components, imports and routes to PostgreSQL.
3. The frontend shows that data as a dashboard and a component graph.
4. For a question, the backend picks the files most relevant to it and sends only those to the AI model, never the whole project. The model can open more files if it needs them.

---

## Tech stack

| Layer    | Tech |
| -------- | ---- |
| Frontend | React, TypeScript, Vite, Tailwind CSS, TanStack Query, React Flow |
| Backend  | Node.js, Express, TypeScript |
| Database | PostgreSQL, Prisma |
| AI       | OpenAI-compatible LLM API |
| Hosting  | Vercel (web), Render (API), Neon (database) |

---

## Project structure

```
decodr/
├── apps/
│   ├── api/      # Express backend
│   └── web/      # React frontend
└── packages/
    └── types/    # Types shared by frontend and backend
```

---

## Running locally

Requires Node.js 20+ and PostgreSQL.

```bash
npm install
cp .env.example .env    # set DATABASE_URL and OPENAI_API_KEY
npm run db:migrate
npm run dev             # web: http://localhost:5173, api: http://localhost:4000
```

Everything except Explain works without an API key.

| Script | What it does |
| ------ | ------------ |
| `npm run dev` | Run the frontend and backend together |
| `npm run build` | Build everything |
| `npm test` | Run the tests |
