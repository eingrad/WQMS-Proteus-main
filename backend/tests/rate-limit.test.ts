/**
 * Login rate limit: failed attempts per IP are capped; successful logins
 * don't count. Uses a small app with the real middleware, behind one trusted
 * proxy hop as in production, so each test can be a different visitor IP.
 */
import express from "express";
import request from "supertest";
import { loginLimiter } from "../src/middleware/rateLimit";

const app = express();
app.set("trust proxy", 1);
app.use(express.json());
app.post("/login", loginLimiter, (req, res) => {
  if (req.body.password === "right") res.json({ success: true });
  else res.status(401).json({ success: false, error: "Invalid email or password" });
});

const login = (ip: string, password: string) =>
  request(app).post("/login").set("X-Forwarded-For", ip).send({ password });

test("20 failed logins are allowed, the 21st gets 429", async () => {
  for (let i = 0; i < 20; i++) await login("203.0.113.1", "wrong").expect(401);
  const blocked = await login("203.0.113.1", "wrong");
  expect(blocked.status).toBe(429);
  expect(blocked.body.error).toMatch(/Too many failed login attempts/);
});

test("the limit is per visitor IP", async () => {
  await login("203.0.113.2", "wrong").expect(401);
});

test("successful logins don't use up the limit", async () => {
  for (let i = 0; i < 25; i++) await login("203.0.113.3", "right").expect(200);
  await login("203.0.113.3", "wrong").expect(401);
});
