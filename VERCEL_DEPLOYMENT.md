# Vercel Deployment Environment Variables

## Required Environment Variables

### Database
```
DATABASE_URL=postgresql://user:password@host:5432/database?sslmode=require
```
- Use Neon, Supabase, or any PostgreSQL provider
- Ensure `sslmode=require` for production

### Authentication
```
COUNCIL_API_TOKENS=token1,token2,token3
```
- Comma-separated list of valid API tokens for production authentication
- Generate with: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
- At least one token required for production

### Cron Job
```
CRON_SECRET=your-cron-secret-token
```
- Secret token for Vercel cron job authentication
- Generate with: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

### Provider API Keys (set per provider)
```
COUNCIL_PROVIDER_KEY_provider_abc123=sk-your-openai-key
COUNCIL_PROVIDER_KEY_provider_def456=sk-your-anthropic-key
```
- Format: `COUNCIL_PROVIDER_KEY_<PROVIDER_ID_UPPERCASE>=<API_KEY>`
- Provider IDs are generated when configuring providers in the UI
- Alternatively, configure providers through the UI which will prompt for keys

### Optional
```
VERCEL_URL=your-project.vercel.app
COUNCIL_CUSTOM_DOMAIN=council.yourdomain.com
COUNCIL_DATA_DIR=/tmp/data
NODE_ENV=production
```

## Vercel Project Settings

1. **Framework Preset**: Other
2. **Build Command**: `npm run vercel-build`
3. **Output Directory**: (leave empty)
4. **Install Command**: `npm install`
5. **Development Command**: `npm run dev`
6. **Root Directory**: (repository root)

## GitHub Repository Settings

1. Set repository to **Private** (recommended for source code protection)
2. Add Vercel as a GitHub App with access to the repository
3. Configure automatic deployments from `main` branch
3. Enable **Deployment Protection** for preview deployments

## Repository Visibility vs Deployment Protection

**Important**: GitHub repository visibility (Public/Private) is separate from Vercel Deployment Protection.

- **GitHub Repository Visibility**: Controls who can see the source code on GitHub. A public repository means anyone can view the code, but they cannot access the deployed application unless Vercel Deployment Protection allows it.

- **Vercel Deployment Protection**: Controls who can access the deployed application (the running website/API). This is configured in Vercel project settings and uses Vercel Authentication.

**Key Points**:
- A public GitHub repository with Vercel Deployment Protection enabled = Source code visible, but deployed app requires authentication
- A private GitHub repository without Vercel Deployment Protection = Source code hidden, but deployed app accessible to anyone with the URL
- **Recommendation**: Use **both** - Private GitHub repository + Vercel Deployment Protection with Vercel Authentication for maximum security

**Current Status**: The repository `bingfram3/Council-debate` is currently **Public** on GitHub. If you want to restrict source code access, change it to Private in GitHub Settings > General > Danger Zone > Change repository visibility.

**Important**: Do not change repository visibility as part of automated deployment. This requires explicit user action in GitHub Settings.

## Deployment Checklist

- [ ] Create Neon/PostgreSQL database
- [ ] Set `DATABASE_URL` in Vercel environment variables
- [ ] Generate and set `COUNCIL_API_TOKENS`
- [ ] Generate and set `CRON_SECRET`
- [ ] Configure provider API keys via UI or environment variables
- [ ] Deploy to Vercel
- [ ] Verify deployment at `https://your-project.vercel.app/api/health`
- [ ] Test provider connections
- [ ] Test job creation and execution
- [ ] Verify cron job runs (check Vercel cron logs)
- [ ] Test authentication with API tokens
- [ ] Test exports/imports
- [ ] Test PDF generation

## Local Development with Production Config

```bash
# Set environment variables
export DATABASE_URL="postgresql://..."
export COUNCIL_API_TOKENS="token1,token2"
export CRON_SECRET="your-cron-secret"
export NODE_ENV=production

# Run locally
npm start
```

## Security Notes

- Never commit `.env` files
- Use Vercel's encrypted environment variables for secrets
- Rotate API tokens periodically
- Monitor Vercel function logs for errors
- Set up alerts for failed cron jobs

## Troubleshooting

### Database Connection Issues
- Verify `DATABASE_URL` format includes `?sslmode=require`
- Check Neon/Supabase IP allowlist (Vercel IPs are dynamic)
- Use connection pooling if available

### Cron Job Not Running
- Verify `CRON_SECRET` is set in Vercel
- Check Vercel cron logs in dashboard
- Ensure cron endpoint returns 200 within 60s

### Provider Keys Not Working
- Keys set via UI are stored in database with env var fallback
- Environment variable format: `COUNCIL_PROVIDER_KEY_PROVIDER_ID=key`
- Provider IDs are case-insensitive in env vars

### Function Timeout
- Default max duration is 60s (Vercel Pro)
- For longer jobs, implement checkpoint/resume via job queue
- Monitor function duration in Vercel dashboard