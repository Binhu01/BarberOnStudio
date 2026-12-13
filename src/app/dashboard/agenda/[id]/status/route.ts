
import { getErrorMessage } from '@/lib/error-message';
import { NextRequest, NextResponse } from "next/server";
import { appointmentStatusSchema } from '../../schemas';
import { changeAppointmentStatus } from "../../actions";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const formData = await request.formData();
  const newStatus = formData.get("new_status") as string;
  const reason = formData.get("reason") as string | null;

  if (!newStatus) {
    return NextResponse.json(
      { error: "Status é obrigatório" },
      { status: 400 }
    );
  }

  try {
    await changeAppointmentStatus({
      event_id: id,
      new_status: appointmentStatusSchema.parse(newStatus),
      reason: reason ?? null,
    });

    return new Response(null, {
      status: 303,
      headers: { Location: `/dashboard/agenda/${id}` },
    });
  } catch (error: unknown) {
    return NextResponse.json(
      { error: getErrorMessage(error) ?? "Erro ao alterar status" },
      { status: 500 }
    );
  }
}
