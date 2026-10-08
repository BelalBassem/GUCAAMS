import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from 'react-router-dom'
import ToastProvider from './components/ToastProvider.jsx'
import AuthProvider from './context/AuthProvider.jsx'
import router from './routes/router.jsx'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // One more try when the server couldn't be reached or failed; a refusal (4xx)
      // or an endpoint that isn't implemented (501) answers the same the second time.
      retry: (failures, error) => failures < 1 && (!error?.status || (error.status >= 500 && error.status !== 501)),
      staleTime: 30 * 1000,
      refetchOnWindowFocus: false,
    },
  },
})

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>
  )
}
