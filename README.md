# Meridian

Location-aware discovery for local business directories, merchants, and products.

Search a city (`business directories in Dubai`) for chambers of commerce, company registers, and mapped directories. Search a category and a city (`clothing in Dubai`, `electronics in Lisbon`) for nearby merchants and product records.

## Run

```bash
npm install
npm run dev
```

The app opens on port 8080. Sign in with email to save directories and merchants to a private pipeline.

## CI

[GitHub Actions](https://github.com/Tajoor621/meridian/actions) runs typecheck, the app unit tests, and a production build on every push and pull request to `main`. There is no deploy job yet: publishing still goes through Vercel, which needs a `VERCEL_TOKEN` that is not stored in the repo.

