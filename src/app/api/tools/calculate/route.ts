import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Lazy-load mathjs to avoid issues during Next.js build-time page data collection
let mathInstance: any = null;

function getMath() {
  if (!mathInstance) {
    const { create, all } = require("mathjs");
    mathInstance = create(all, {});

    // Remove potentially dangerous functions
    const BLOCKED = ["import", "createUnit"];
    BLOCKED.forEach((fn: string) => {
      if (mathInstance[fn]) {
        delete mathInstance[fn];
      }
    });
  }
  return mathInstance;
}

export async function POST(req: NextRequest) {
  try {
    const { expression } = await req.json();

    if (!expression || typeof expression !== "string") {
      return NextResponse.json(
        { error: "expression (string) is required" },
        { status: 400 }
      );
    }

    if (expression.length > 500) {
      return NextResponse.json(
        { error: "Expression too long (max 500 chars)" },
        { status: 400 }
      );
    }

    const math = getMath();
    const result = math.evaluate(expression);
    return NextResponse.json({
      expression,
      result: String(result),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Evaluation failed";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
