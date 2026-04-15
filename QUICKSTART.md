# 🚀 QUICK START - Test the Implementation Right Now

## 5-Minute Setup

### Terminal 1: Start Django Backend
```bash
cd backend
python manage.py runserver
```
✅ Running on http://localhost:8000

### Terminal 2: Start Frontend (React)
```bash
cd Frontend
npm run dev
```
✅ Running on http://localhost:3000

### Terminal 3: Start Cloud Service
```bash
cd Cloud-automation
pip install -r requirements.txt
python sso_service.py
```
✅ Running on http://localhost:9000

---

## Testing (30 seconds)

1. Open: **http://localhost:3000** → Login (any credentials)
2. Click **Chat** sidebar icon
3. Click **"Cloud Automation"** button (below "New Chat")
4. ✨ New tab opens → See success message!

---

## What You'll See

### Terminal 1 (Backend)
```
Generated cloud SSO token for user john
```

### Terminal 3 (Cloud Service)
```
JWKS updated successfully
Token verified for user: user@example.com
User user@example.com with roles ['cloud_admin'] logged in via SSO
```

### Browser Tab (Cloud Service)
```json
{
  "status": "success",
  "message": "Logged in successfully",
  "user": {
    "id": "5",
    "email": "user@example.com",
    "username": "john",
    "roles": ["cloud_admin"]
  },
  "redirect_url": "/dashboard"
}
```

---

## Quick Debug Checklist

- [ ] Backend running? `localhost:8000/api/accounts/.well-known/jwks.json`
- [ ] Frontend running? `localhost:3000`
- [ ] Cloud service running? `localhost:9000`
- [ ] Logged in to Gini? Check browser auth
- [ ] RSA keys in .env? Check `GINI_SIGNING_PRIVATE_KEY`
- [ ] No red errors in console? F12 → Console tab

---

## File Structure Created

```
✅ backend/accounts/cloud_sso.py          → JWT token generation
✅ backend/accounts/views.py              → SSO endpoints (updated)
✅ backend/accounts/urls.py               → Routes (updated)
✅ backend/multimodel/settings.py         → Config (updated)
✅ backend/.env                           → RSA keys (updated)

✅ Frontend/src/components/chat/ChatSidebar.tsx → Button (updated)

✅ Cloud-automation/sso_service.py        → Token validation service
✅ Cloud-automation/requirements.txt      → Dependencies
✅ Cloud-automation/README_SSO.md         → Full setup guide

✅ IMPLEMENTATION_COMPLETE.md             → Full documentation
```

---

## Next Steps (After Testing)

1. **For Production**: Update URLs from localhost to real domains
2. **RBAC**: Add more role checks in cloud service
3. **Database**: Store users in cloud service DB
4. **Admin Panel**: Add UI to manage cloud users from Gini
5. **Webhooks**: Auto-provision users when created in Gini

---

## Common Issues & Fixes

| Issue | Fix |
|-------|-----|
| "No token provided" | Ensure you're logged in to Gini first |
| "Public key not found" | Check backend is running on port 8000 |
| "Token expired" | Token TTL = 120sec, click button again |
| "Invalid signature" | Regenerate RSA keys: `python generate_keys.py` |

---

## Key Endpoints

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| POST | `/api/accounts/cloud-sso-token/` | ✅ Required | Get JWT token |
| GET | `/api/accounts/.well-known/jwks.json` | ❌ Public | Public keys |
| POST | `/sso/login` | ❌ Form | Validate & login |
| GET | `/api/resources` | ✅ JWT | Protected resource |

---

## Architecture Diagram

```
┌─ Gini Frontend (React)
│  └─ "Cloud Automation" button → POST /cloud-sso-token/ → {token}
│
├─ Gini Backend (Django)
│  ├─ /api/accounts/cloud-sso-token/ → Generate JWT (RS256)
│  └─ /api/accounts/.well-known/jwks.json → Public key
│
└─ Cloud Service (Flask)
   └─ /sso/login → Verify JWT → Create session → Redirect
```

---

## Token Flow

```
1. User logged in ✅
2. Click button 🔘
3. Backend generates JWT ✨
4. Frontend submits token 📤
5. Cloud validates signature 🔐
6. Cloud creates session ✔️
7. User logged in to cloud! 🎉
```

---

## ⏱️ Timing

- **Token TTL**: 120 seconds (2 minutes)
- **JWKS Cache**: Auto-refresh on miss
- **Total Setup**: ~5 minutes
- **Test Time**: ~30 seconds

---

**Ready? Start those 3 terminals and test! 🚀**

Questions? Check: `Cloud-automation/README_SSO.md` or `IMPLEMENTATION_COMPLETE.md`
