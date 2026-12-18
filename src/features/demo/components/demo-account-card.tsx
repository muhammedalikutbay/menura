import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { DEMO_TTL_HOURS } from "../config";
import { EndDemoButton } from "./end-demo";

/** Replaces the profile, password and delete cards on the account page of a demo visitor. */
export function DemoAccountCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Demo hesabı</CardTitle>
        <CardDescription>
          Hazır bir restoranla Menura&rsquo;yı deniyorsunuz. Bu hesabın e-postası ve şifresi yoktur; yaptığınız
          değişiklikler yalnızca bu demoda geçerlidir ve {DEMO_TTL_HOURS} saat sonra silinir. Gerçek veya kişisel bilgi
          girmeyin.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <p className="type-body text-fg-muted">
          Demoyu bitirdiğinizde bu kopyaya bir daha ulaşamazsınız.
        </p>
      </CardContent>
      <CardFooter className="justify-end">
        <EndDemoButton size="md" className="w-full sm:w-auto" />
      </CardFooter>
    </Card>
  );
}
