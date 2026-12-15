import { NextResponse } from "next/server";
import { DatabaseNotConfiguredError } from "./db/client";

export function apiError(error: unknown): NextResponse {
  if (error instanceof DatabaseNotConfiguredError) {
    return NextResponse.json({ error: error.message }, { status: 503 });
  }
  const message = error instanceof Error ? error.message : "Unexpected error";
  return NextResponse.json({ error: message }, { status: 400 });
}
