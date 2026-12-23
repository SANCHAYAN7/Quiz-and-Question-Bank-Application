using System;

internal static class ExamPolicy
{
    public static readonly Uri StudentSignIn = new("https://quiznexa-student.vercel.app/?kiosk=1#/sign-in");

    public static bool IsStudentOrigin(string value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var uri) &&
        uri.Scheme == Uri.UriSchemeHttps &&
        uri.IdnHost.Equals(StudentSignIn.IdnHost, StringComparison.OrdinalIgnoreCase) &&
        uri.IsDefaultPort && uri.UserInfo.Length == 0;
}

