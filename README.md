# SmartStock

Inventory and sales management for small business owners, independent sellers and student entrepreneurs. Group 6 project.

## Status
| Part | State |
|---|---|
| Website (React + Vite) | Pages built, running on sample data |
| Backend API (Node.js + Express) | Written, awaiting full test against Supabase |
| Database (Supabase / PostgreSQL) | Script written, project not yet set up |
| Website to API connection | Not started |
| Deployment | Not started |
| Mobile app | Later phase |

## Features
Dashboard, products, inventory (stock in/out), sales, expenses, reports and settings.

## Project structure

    src/          website source
    public/       static files
    backend/      Express API
    database/     SQL scripts

## Requirements
Node.js 22.12 or newer, Git, and a Supabase project.

## Run the website
From the project root:

    npm install
    npm run dev

Open http://localhost:5173

## Set up the database
1. Create a Supabase project.
2. In the SQL Editor, run `database/schema.sql` once.
3. Under Authentication > Users, add a test user with auto confirm ticked.

`database/reset.sql` **deletes all SmartStock data**. Use it only to remove an earlier version of the tables.

## Run the backend

    cd backend
    npm install
    copy .env.example .env     # Mac/Linux: cp .env.example .env
    npm run dev

Check http://localhost:4000/health

| Variable | Meaning |
|---|---|
| SUPABASE_URL | Project URL |
| SUPABASE_SECRET_KEY | Secret key, backend only |
| SUPABASE_PUBLISHABLE_KEY | Public key, used by the test |
| TEST_EMAIL, TEST_PASSWORD | Test user |
| FRONTEND_URL | Website address allowed to call the API |
| PORT | API port (default 4000) |

With the server running, test it in a second terminal from `backend/` with `npm run smoke`. It creates test records, so use a test account.

## API
All routes except `/health` need `Authorization: Bearer <Supabase access token>`.

| Route | Purpose |
|---|---|
| GET /me | Current user and business settings |
| POST /business | Create the business |
| PUT /settings | Update settings |
| GET, POST /products | List, add |
| PUT, DELETE /products/:id | Edit, remove |
| GET, POST /movements | Stock history, stock in/out |
| GET, POST /sales | List, record |
| PATCH /sales/:id | Mark paid or refund |
| GET, POST /expenses | List, add |
| DELETE /expenses/:id | Remove |

## Team workflow
1. `git checkout main` then `git pull`
2. `git checkout -b feature/short-name`
3. Commit, push and open a pull request
4. One teammate reviews before merging

No direct pushes to `main`. **Never commit `.env` or secret keys.**
