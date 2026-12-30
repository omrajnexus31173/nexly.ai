import { requireApiUser } from "@/lib/auth";
import { deployToVercel, refreshVercelDeployment } from "@/lib/integrations/vercel";
import { apiErrorResponse } from "@/lib/security";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    return Response.json(await refreshVercelDeployment(user.id, id));
  } catch (error) { return apiErrorResponse(error); }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiUser();
    const { id } = await context.params;
    const body = await request.json();
    if (body.action === "refresh") return Response.json(await refreshVercelDeployment(user.id, id));
    const deployment = await deployToVercel(user.id, id, {
      authorized: body.authorized === true,
      target: body.target === "production" ? "production" : "preview",
      projectName: body.projectName,
      env: Array.isArray(body.env) ? body.env.filter((item: { key?: string; value?: string }) => item.key && item.value) : undefined,
    });
    return Response.json(deployment, { status: 201 });
  } catch (error) { return apiErrorResponse(error); }
}
