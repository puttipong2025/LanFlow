import Swal from 'sweetalert2';
import withReactContent from 'sweetalert2-react-content';

const MySwal = withReactContent(Swal);

export const swalButtonClasses = {
  confirmButton: 'bg-commit text-white px-4 py-2 rounded-md font-bold mx-2',
  cancelButton: 'bg-actionSecondary/90 text-white px-4 py-2 rounded-md font-bold mx-2'
};

export const appSwal = MySwal.mixin({
  customClass: swalButtonClasses,
  buttonsStyling: false
});

export async function runBlockingAction<T>(title: string, action: () => Promise<T>) {
  void appSwal.fire({
    title,
    allowEscapeKey: false,
    allowOutsideClick: false,
    showConfirmButton: false,
    didOpen: () => appSwal.showLoading(),
  });
  try {
    return await action();
  } finally {
    appSwal.close();
  }
}

export default appSwal;
