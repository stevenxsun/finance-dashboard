import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-helpers";
import { undoLastEdit } from "@/lib/edits";

export async function POST() {
  try {
    return NextResponse.json(await undoLastEdit());
  } catch (error) {
    return apiError(error);
  }
}
