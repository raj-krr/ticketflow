import * as authService from "../services/auth.service.js";
import { sendSuccess } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import type { LoginInput, RegisterInput } from "../validators/schemas.js";

export const register = asyncHandler(async (req, res) => {
  const result = await authService.registerUser(req.body as RegisterInput);
  sendSuccess(res, 201, "Account registered successfully", result);
});

export const login = asyncHandler(async (req, res) => {
  const result = await authService.loginUser(req.body as LoginInput);
  sendSuccess(res, 200, "Logged in successfully", result);
});

export const me = asyncHandler(async (req, res) => {
  const user = await authService.getCurrentUser(req.user!.id);
  sendSuccess(res, 200, "Current user fetched successfully", user);
});
