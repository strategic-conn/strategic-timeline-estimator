import { NextResponse } from "next/server";

import { askEsther, EstherError, errorResponse, requireEstimator, statementsTask } from "@/lib/esther/estimate/server";
import { statementsRequestSchema, statementsResultSchema } from "@/lib/esther/estimate/types";

export const maxDuration = 120;

/**
 * Words the questions of a reading saved before Esther wrote `statements`
 * (Continue with Esther). No document, writes nothing; the browser keeps the
 * result on the waiting estimate, so it is asked for once.
 */
export async function POST(req: Request) {
  const gate = await requireEstimator();
  if (gate) return gate.error;
  try {
    const body = statementsRequestSchema.safeParse(await req.json().catch(() => null));
    if (!body.success) throw new EstherError("bad_input", "Those questions couldn't be read.");
    const result = await askEsther({
      task: statementsTask(body.data),
      schema: statementsResultSchema,
      step: "statements",
      signal: req.signal,
    });
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
