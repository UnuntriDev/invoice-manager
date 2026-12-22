import { NextRequest } from "next/server";
import * as bufferService from "@/lib/services/buffer.service";
import { successResponse, errorResponse, validateCuid } from "@/lib/api-utils";

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const invalid = validateCuid(id);
    if (invalid) return invalid;
    await bufferService.rejectDocument(id);
    return successResponse({ rejected: true });
  } catch (error) {
    return errorResponse(error);
  }
}
