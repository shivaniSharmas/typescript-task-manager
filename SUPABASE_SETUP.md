# Supabase setup

This app uses Supabase Auth and Postgres so board members can sign in from different devices.

1. Create a Supabase project.
2. In the Supabase SQL Editor, run [`supabase/schema.sql`](supabase/schema.sql) once.
   For an existing project, also run [`supabase/member_profiles.sql`](supabase/member_profiles.sql) to enable admin display-name editing.
   Run [`supabase/task_assignments.sql`](supabase/task_assignments.sql) to enable task assignments on an existing project.
   Run [`supabase/task_activity.sql`](supabase/task_activity.sql) to enable task activity history.
3. Copy `.env.example` to `.env` and fill in the project URL and publishable key from the project's **Connect** dialog or **Settings → API Keys**.
4. Restart the Vite server with `npm run dev`.
5. Create the first account. It becomes the admin of its own board.
6. Deploy the invitation function and configure email delivery as described below.
7. From **Share board**, invite a registered email as Employee or Guest, or send a secure invitation link to a new user.

Employees can add and edit tasks and columns. Guests have read-only access. Admins can invite members, change roles, and remove members. Database row-level security enforces these permissions.

### Enable invitation emails

The app saves the board invite first, then calls a Supabase Edge Function. The function verifies the signed-in board admin and sends a Supabase Auth invitation; the project's secret key stays on the server.

1. Install the Supabase CLI from the [official installation guide](https://supabase.com/docs/guides/cli).
2. In a terminal at the project root, sign in and link this folder to your project:

   ```sh
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   ```

3. Deploy the function:

   ```sh
   npx supabase functions deploy send-board-invite
   ```

4. In Supabase **Authentication → URL Configuration**, add your app URL to the redirect allow list (for local development, `http://localhost:5173/**`). The Edge Function's redirect URL defaults to `http://localhost:5173/`; set the `APP_URL` function secret to your deployed app URL when deploying the app.
5. Configure a custom SMTP provider under **Authentication → SMTP Settings** to deliver mail to users outside Supabase's limited default email service. Customize the **Invite user** email template if desired.

Existing registered users are added directly to the board and do not receive a separate email. New users receive the Supabase invitation email and are assigned the selected board role by the database trigger.

Existing accounts and task data from the previous browser-only demo are not migrated automatically; export any data you want to keep before switching.
