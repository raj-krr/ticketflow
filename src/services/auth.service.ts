import bcrypt from "bcryptjs";
import jwt, { type SignOptions } from "jsonwebtoken";
import { query } from "../config/db.js";
import { env } from "../config/env.js";
import type { AuthUser, UserRow } from "../types/domain.js";
import { ApiError } from "../utils/ApiError.js";
import type { LoginInput, RegisterInput } from "../validators/schemas.js";

function toAuthUser(row: Pick<UserRow, "id" | "email" | "name" | "role">): AuthUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
  };
}

function signToken(user: AuthUser): string {
  const options: SignOptions = {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions["expiresIn"],
  };
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    },
    env.JWT_SECRET,
    options
  );
}

export async function registerUser(input: RegisterInput): Promise<{ user: AuthUser; token: string }> {
  const passwordHash = await bcrypt.hash(input.password, 12);
  // Public registration ALWAYS assigns role 'user' (prevents privilege escalation).
  const result = await query<UserRow>(
    `INSERT INTO users (email, name, password_hash, role)
     VALUES ($1, $2, $3, 'user')
     RETURNING id, email, name, role`,
    [input.email.toLowerCase(), input.name, passwordHash]
  );

  const row = result.rows[0];
  if (!row) {
    throw new ApiError(500, "Failed to register user.");
  }
  const user = toAuthUser(row);
  return { user, token: signToken(user) };
}

export async function loginUser(input: LoginInput): Promise<{ user: AuthUser; token: string }> {
  const result = await query<UserRow>(
    `SELECT id, email, name, password_hash, role FROM users WHERE email = $1`,
    [input.email.toLowerCase()]
  );

  const row = result.rows[0];
  if (!row) {
    throw new ApiError(401, "Invalid email or password.", { code: "INVALID_CREDENTIALS" });
  }

  const matches = await bcrypt.compare(input.password, row.password_hash);
  if (!matches) {
    throw new ApiError(401, "Invalid email or password.", { code: "INVALID_CREDENTIALS" });
  }

  const user = toAuthUser(row);
  return { user, token: signToken(user) };
}

export async function getCurrentUser(userId: string): Promise<AuthUser> {
  const result = await query<UserRow>(
    `SELECT id, email, name, role FROM users WHERE id = $1`,
    [userId]
  );
  const row = result.rows[0];
  if (!row) {
    throw new ApiError(404, "User account not found.", { code: "USER_NOT_FOUND" });
  }
  return toAuthUser(row);
}
