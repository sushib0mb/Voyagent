import { ApiError, errorResponse, withUser } from "@/lib/auth";
import { tripLimiter } from "@/lib/limits";
import { MAX_RECEIPT_BYTES, tripStore } from "@/lib/store";

// an expense's receipt photo. POST sends the image itself as the body (Content-Type image/jpeg, image/png or
// image/webp) and replaces any earlier photo; DELETE removes it. only stored for now: nothing reads the receipt

// the first bytes of each accepted image type, so a file is what its Content-Type says
const SIGNATURES: Record<string, (b: Uint8Array) => boolean> = {
    "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    "image/png": (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
    "image/webp": (b) => String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP",
};

export async function POST(req: Request, ctx: RouteContext<"/api/trips/[id]/expenses/[expenseId]/receipt">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id, expenseId } = await ctx.params;
            const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
            const looksRight = SIGNATURES[type];
            if (!looksRight) throw new ApiError(400, "a receipt must be a JPEG, PNG or WebP image");
            if (Number(req.headers.get("content-length")) > MAX_RECEIPT_BYTES) throw new ApiError(413, "the receipt photo is too large");
            const bytes = new Uint8Array(await req.arrayBuffer());
            if (!bytes.byteLength) throw new ApiError(400, "the receipt photo is empty");
            if (!looksRight(bytes)) throw new ApiError(400, "the file is not the image type it claims to be");
            return Response.json(await tripStore().setReceipt(user.id, id, expenseId, bytes, type));
        });
    } catch (e) {
        return errorResponse(e);
    }
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/trips/[id]/expenses/[expenseId]/receipt">) {
    try {
        return await withUser(tripLimiter, req, async (user) => {
            const { id, expenseId } = await ctx.params;
            return Response.json(await tripStore().removeReceipt(user.id, id, expenseId));
        });
    } catch (e) {
        return errorResponse(e);
    }
}
